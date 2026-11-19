import { sql, type Kysely, type Transaction } from "kysely";
import {
  LINK_STATES,
  type LinkSnapshot,
  type LinkState,
  type LinkStateStore,
  type ProbeClass,
  type Step,
  type Transition,
} from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";

/** O que a sonda observou, para `iam_availability_evidence` e `iam_link_state.last_probe_*` (doc 02 §3.5). */
export interface ObservacaoDaSonda {
  cls: ProbeClass;
  /** Motivo técnico curto (`ECONNREFUSED`, `pin_mismatch`...), nunca corpo de resposta. */
  motivo: string;
  duracaoMs?: number;
}

export interface OpcoesDoArmazem {
  /** `audit_log.actor_service`: `cmiam-contingency` no sondador, `cmiam-cli` no comando local. */
  actorService: string;
  /** Detalhe do ator no log de auditoria (`os_operator` no comando). */
  atorNaAuditoria?: Record<string, string | number | boolean | null>;
  observacao?: ObservacaoDaSonda;
}

interface LinhaDoEstado {
  state: string;
  since: Date;
  consecutive_failures: number;
  first_failure_at: Date | null;
  available_streak: number;
  refused_streak: number;
  ever_available: boolean;
  pending_items: number;
  reconciliation_confirmed: boolean;
  declared_since: Date | null;
  declared_until: Date | null;
  declared_used_ms: string;
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());
const ms = (d: Date | null): number | null => (d === null ? null : d.getTime());

/** Lê o snapshot do SDK da linha. `state` fora do conjunto é dado de fora: lança (falha fechado). */
export function snapshotDaLinha(linha: LinhaDoEstado): LinkSnapshot {
  if (!(LINK_STATES as readonly string[]).includes(linha.state)) {
    throw new Error(`iam_link_state.state inválido: ${linha.state}`);
  }
  return {
    state: linha.state as LinkState,
    since: linha.since.getTime(),
    failures: linha.consecutive_failures,
    firstFailureAt: ms(linha.first_failure_at),
    availableStreak: linha.available_streak,
    refusedStreak: linha.refused_streak,
    everAvailable: linha.ever_available,
    pendingItems: linha.pending_items,
    reconciliationConfirmed: linha.reconciliation_confirmed,
    declaredSince: ms(linha.declared_since),
    declaredUntil: ms(linha.declared_until),
    declaredUsedMs: Number(linha.declared_used_ms),
  };
}

/**
 * `iam_link_state` como o `LinkStateStore` do SDK (`applyLinkEvent`): o `update` roda dentro de UMA
 * transação, com a linha travada por `SELECT ... FOR UPDATE`, e grava o snapshot que a função de
 * transição devolver junto com as transições. Duas sondas, ou a sonda e o comando
 * `cmiam-contingency declare`, nunca perdem uma o resultado da outra.
 *
 * Cada transição gera, na MESMA transação:
 *   - uma linha em `iam_availability_evidence` (classe, motivo, duração, estados, falhas);
 *   - uma linha em `audit_log` com `contingency.state_changed` (doc 02 §13).
 *
 * Os efeitos (`alert_critical` etc.) NÃO são executados aqui: o SDK manda o chamador executá-los
 * depois do commit.
 */
export class PgLinkStateStore implements LinkStateStore {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly organizationId: string,
    private readonly opcoes: OpcoesDoArmazem,
  ) {}

  async update(fn: (current: LinkSnapshot | undefined) => Step): Promise<Step> {
    const org = this.organizationId;
    return withTenant(
      this.db,
      { organizationId: org, actorService: this.opcoes.actorService },
      async (trx) => {
        // A primeira linha de uma organização nasce sob trava: duas escritas simultâneas sem linha
        // não podem ambas "não achar" e inserir.
        await sql`select pg_advisory_xact_lock(hashtextextended(${"iam-link-state:" + org}, 0))`.execute(
          trx,
        );
        const linha = await trx
          .selectFrom("iam_link_state")
          .select([
            "state",
            "since",
            "consecutive_failures",
            "first_failure_at",
            "available_streak",
            "refused_streak",
            "ever_available",
            "pending_items",
            "reconciliation_confirmed",
            "declared_since",
            "declared_until",
            "declared_used_ms",
          ])
          .where("organization_id", "=", org)
          .forUpdate()
          .executeTakeFirst();
        const step = fn(linha ? snapshotDaLinha(linha) : undefined);
        // Pedido recusado não escreve nada, EXCETO quando a recusa veio junto de uma transição
        // (declaração vencida que o teto de 240 min fecha: `cap_reached` + volta a `ANOMALY`).
        if (step.rejected === undefined || step.transitions.length > 0) {
          await this.gravar(trx, step);
        }
        return step;
      },
    );
  }

  private async gravar(trx: Transaction<Database>, step: Step): Promise<void> {
    const s = step.snapshot;
    const obs = this.opcoes.observacao;
    const agora = new Date().toISOString();
    const valores = {
      state: s.state,
      since: new Date(s.since).toISOString(),
      consecutive_failures: s.failures,
      first_failure_at: iso(s.firstFailureAt),
      available_streak: s.availableStreak,
      refused_streak: s.refusedStreak,
      ever_available: s.everAvailable,
      pending_items: s.pendingItems,
      reconciliation_confirmed: s.reconciliationConfirmed,
      declared_since: iso(s.declaredSince),
      declared_until: iso(s.declaredUntil),
      declared_used_ms: s.declaredUsedMs,
      updated_at: agora,
      ...(obs
        ? {
            last_probe_at: agora,
            last_probe_class: obs.cls,
            last_probe_reason: obs.motivo,
            ...(obs.cls === "available" ? { last_available_at: agora } : {}),
          }
        : {}),
    };
    await trx
      .insertInto("iam_link_state")
      .values({ organization_id: this.organizationId, ...valores })
      .onConflict((oc) => oc.column("organization_id").doUpdateSet(valores))
      .execute();
    for (const t of step.transitions) await this.gravarTransicao(trx, t);
  }

  private async gravarTransicao(trx: Transaction<Database>, t: Transition): Promise<void> {
    const org = this.organizationId;
    const obs = this.opcoes.observacao;
    // Só a transição causada por UMA sonda carrega o que ela observou.
    const daSonda = obs !== undefined && t.cause.startsWith("probe:") ? obs : undefined;
    const evidencia = await trx
      .insertInto("iam_availability_evidence")
      .values({
        organization_id: org,
        observed_at: new Date(t.at).toISOString(),
        class: daSonda?.cls ?? null,
        reason: daSonda?.motivo ?? t.cause,
        duration_ms: daSonda?.duracaoMs === undefined ? null : Math.round(daSonda.duracaoMs),
        kid: null,
        nonce_hash: null,
        state_from: t.from,
        state_to: t.to,
        failure_count: t.failures,
      })
      .returning("evidence_id")
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: org,
        actor_user_id: null,
        action: "contingency.state_changed",
        entity_table: "iam_link_state",
        entity_id: org,
        changes: JSON.stringify({
          ...this.opcoes.atorNaAuditoria,
          from: t.from,
          to: t.to,
          cause: t.cause,
          reason: daSonda?.motivo ?? null,
          failures: t.failures,
          evidence_id: evidencia.evidence_id,
        }),
        actor_service: this.opcoes.actorService,
      })
      .execute();
  }
}
