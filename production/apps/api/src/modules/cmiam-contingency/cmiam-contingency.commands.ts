import {
  applyLinkEvent,
  type LinkConfig,
  type ProbeClass,
  type RejectReason,
} from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { CmiamCommandError } from "../cmiam-integration/cmiam-integration.commands.js";
import { alertarAdministradores } from "../cmiam-login/cmiam-auditoria.js";
import { PgLinkStateStore } from "./cmiam-link-store.js";

/**
 * F3 do CMIaM, C-1 — a lógica do comando local `cmiam-contingency` (`scripts/cmiam-contingency.ts`
 * é só o invólucro de linha de comando), doc 02 §3.4. Mora em `src/` para os testes exercitarem
 * EXATAMENTE o que o operador roda.
 *
 *   cmiam-contingency declare --reason "<texto>" --ttl-minutes 60
 *   cmiam-contingency end --reason "<texto>"
 *   cmiam-contingency status
 *
 * (`grant` é da liberação temporária, F4.)
 *
 * ## Regras (doc 02 §3.4)
 *  - Só se declara a partir de `ANOMALY` (falha real classificada como anomalia, como certificado
 *    vencido) ou para renovar uma declaração em curso. Prazo padrão de 60 min; renovar soma, com
 *    teto cumulativo de 240 min por incidente. Esse teto e a recusa por estado são do `reduce` do SDK.
 *  - O comando FAZ UMA SONDA e recusa se ela responder `available` ou `service_refused`.
 *  - Não existe tela nem rota para declarar: este comando, no servidor, é o único caminho.
 *  - Auditoria com o usuário real do sistema operacional, o motivo e alerta crítico aos
 *    administradores com a idade do último feed (as recusas desse período podem não ter chegado).
 *
 * Conecta como `cmcrm_iam_admin` (0123 + 0128): ler e escrever `iam_link_state`, gravar evidência e
 * auditoria, e inserir em `notifications` para o alerta. Nunca imprime chave nem URL de banco.
 */

const ACTOR_SERVICE = "cmiam-cli";
const MOTIVO_MAXIMO = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const RECUSAS: Record<RejectReason, string> = {
  not_in_anomaly:
    "só se declara a partir do estado ANOMALY (ou para renovar uma declaração em curso)",
  not_declared: "não há declaração em curso para encerrar",
  probe_responded:
    "a sonda respondeu available ou service_refused: o CMIaM está de pé, não há o que declarar",
  cap_reached: "o teto cumulativo de 240 min de declaração deste incidente foi atingido",
  invalid_ttl: "o prazo precisa ser inteiro entre 1 e 240 minutos",
};

export interface SondaFeita {
  cls: ProbeClass;
  reason: string;
}

export interface EstadoDaContingencia {
  state: string;
  since: Date;
  consecutiveFailures: number;
  availableStreak: number;
  refusedStreak: number;
  everAvailable: boolean;
  pendingItems: number;
  declaredUntil: Date | null;
  declaredMinutesUsed: number;
  lastProbeAt: Date | null;
  lastProbeClass: string | null;
  lastProbeReason: string | null;
  lastAvailableAt: Date | null;
  securityCursor: string;
  lastFeedAt: Date | null;
  /** Idade do último feed de eventos, em segundos; `null` se nunca houve. */
  lastFeedAgeSeconds: number | null;
  openRefusals: number;
}

function exigirOrganizacao(organizationId: string): string {
  if (!UUID.test(organizationId)) {
    throw new CmiamCommandError("USAGE", "organization-id precisa ser um UUID");
  }
  return organizationId.toLowerCase();
}

function exigirMotivo(motivo: string | undefined): string {
  const texto = (motivo ?? "").trim();
  if (texto.length === 0) throw new CmiamCommandError("USAGE", "informe --reason");
  if (texto.length > MOTIVO_MAXIMO) {
    throw new CmiamCommandError("USAGE", `--reason passa de ${MOTIVO_MAXIMO} caracteres`);
  }
  return texto;
}

function contexto(organizationId: string, operador: string) {
  return {
    organizationId,
    actorService: ACTOR_SERVICE,
    actorContext: { os_operator: operador },
  };
}

export async function statusDaContingencia(
  db: Kysely<Database>,
  organizationId: string,
  operador: string,
  agora: Date = new Date(),
): Promise<EstadoDaContingencia> {
  const org = exigirOrganizacao(organizationId);
  return withTenant(db, contexto(org, operador), async (trx) => {
    const linha = await trx
      .selectFrom("iam_link_state")
      .selectAll()
      .where("organization_id", "=", org)
      .executeTakeFirst();
    const abertas = await trx
      .selectFrom("iam_refusal_ledger")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("organization_id", "=", org)
      .where("cleared_at", "is", null)
      .executeTakeFirstOrThrow();
    const ultimoFeed = linha?.last_feed_at ?? null;
    return {
      state: linha?.state ?? "NORMAL",
      since: linha?.since ?? agora,
      consecutiveFailures: linha?.consecutive_failures ?? 0,
      availableStreak: linha?.available_streak ?? 0,
      refusedStreak: linha?.refused_streak ?? 0,
      everAvailable: linha?.ever_available ?? false,
      pendingItems: linha?.pending_items ?? 0,
      declaredUntil: linha?.declared_until ?? null,
      declaredMinutesUsed: Math.round(Number(linha?.declared_used_ms ?? 0) / 60_000),
      lastProbeAt: linha?.last_probe_at ?? null,
      lastProbeClass: linha?.last_probe_class ?? null,
      lastProbeReason: linha?.last_probe_reason ?? null,
      lastAvailableAt: linha?.last_available_at ?? null,
      securityCursor: linha?.security_cursor ?? "0",
      lastFeedAt: ultimoFeed,
      lastFeedAgeSeconds: ultimoFeed
        ? Math.max(0, Math.round((agora.getTime() - ultimoFeed.getTime()) / 1000))
        : null,
      openRefusals: Number(abertas.n),
    };
  });
}

export interface ResultadoDaDeclaracao {
  until: Date;
  ttlMinutes: number;
  probe: SondaFeita;
  lastFeedAgeSeconds: number | null;
}

export async function declararContingencia(
  db: Kysely<Database>,
  organizationId: string,
  args: {
    reason: string | undefined;
    ttlMinutes?: number;
    operator: string;
    /** Faz UMA sonda ao CMIaM (a do SDK, com o canal fixado). Injetada para o teste. */
    probe: () => Promise<SondaFeita>;
    linkConfig?: LinkConfig;
    now?: () => number;
  },
): Promise<ResultadoDaDeclaracao> {
  const org = exigirOrganizacao(organizationId);
  const motivo = exigirMotivo(args.reason);
  const ttl = args.ttlMinutes ?? 60;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 240) {
    throw new CmiamCommandError("USAGE", RECUSAS.invalid_ttl);
  }
  const agora = args.now ?? Date.now;

  const sonda = await args.probe();
  const armazem = new PgLinkStateStore(db, org, {
    actorService: ACTOR_SERVICE,
    atorNaAuditoria: { os_operator: args.operator },
    observacao: { cls: sonda.cls, motivo: sonda.reason },
  });
  const step = await applyLinkEvent(
    armazem,
    { kind: "declare", at: agora(), ttlMinutes: ttl, probe: sonda.cls },
    args.linkConfig,
  );

  if (step.rejected !== undefined) {
    await withTenant(db, contexto(org, args.operator), (trx) =>
      trx
        .insertInto("audit_log")
        .values({
          organization_id: org,
          actor_user_id: null,
          action: "contingency.declare_refused",
          entity_table: "iam_link_state",
          entity_id: org,
          changes: JSON.stringify({
            os_operator: args.operator,
            refusal: step.rejected,
            probe_class: sonda.cls,
            probe_reason: sonda.reason,
          }),
          actor_service: ACTOR_SERVICE,
        })
        .execute(),
    );
    throw new CmiamCommandError(`DECLARE_${step.rejected.toUpperCase()}`, RECUSAS[step.rejected]);
  }

  const ate = new Date(step.snapshot.declaredUntil!);
  const estado = await statusDaContingencia(db, org, args.operator, new Date(agora()));
  await withTenant(db, contexto(org, args.operator), async (trx) => {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: org,
        actor_user_id: null,
        action: "contingency.declared",
        entity_table: "iam_link_state",
        entity_id: org,
        changes: JSON.stringify({
          os_operator: args.operator,
          reason: motivo,
          ttl_minutes: ttl,
          declared_until: ate.toISOString(),
          probe_class: sonda.cls,
          probe_reason: sonda.reason,
          last_feed_age_seconds: estado.lastFeedAgeSeconds,
        }),
        actor_service: ACTOR_SERVICE,
      })
      .execute();
    await alertarAdministradores(trx, org, {
      title: "Contingência do login único DECLARADA",
      body: `Declaração manual no servidor, válida até ${ate.toISOString()}. O login por contingência está aberto. ${
        estado.lastFeedAgeSeconds === null
          ? "Nunca houve leitura do feed de eventos."
          : `Último feed de eventos há ${Math.round(estado.lastFeedAgeSeconds / 60)} min: recusas feitas desde então podem não ter chegado.`
      }`,
      sourceTable: "iam_link_state",
      sourceId: org,
    });
  });
  return {
    until: ate,
    ttlMinutes: ttl,
    probe: sonda,
    lastFeedAgeSeconds: estado.lastFeedAgeSeconds,
  };
}

export async function encerrarContingencia(
  db: Kysely<Database>,
  organizationId: string,
  args: {
    reason: string | undefined;
    operator: string;
    linkConfig?: LinkConfig;
    now?: () => number;
  },
): Promise<{ state: string }> {
  const org = exigirOrganizacao(organizationId);
  const motivo = exigirMotivo(args.reason);
  const armazem = new PgLinkStateStore(db, org, {
    actorService: ACTOR_SERVICE,
    atorNaAuditoria: { os_operator: args.operator },
  });
  const step = await applyLinkEvent(
    armazem,
    { kind: "end_declaration", at: (args.now ?? Date.now)() },
    args.linkConfig,
  );
  if (step.rejected !== undefined) {
    throw new CmiamCommandError(`END_${step.rejected.toUpperCase()}`, RECUSAS[step.rejected]);
  }
  await withTenant(db, contexto(org, args.operator), async (trx) => {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: org,
        actor_user_id: null,
        action: "contingency.declaration_ended",
        entity_table: "iam_link_state",
        entity_id: org,
        changes: JSON.stringify({ os_operator: args.operator, reason: motivo }),
        actor_service: ACTOR_SERVICE,
      })
      .execute();
    await alertarAdministradores(trx, org, {
      title: "Declaração de contingência encerrada",
      body: "A declaração manual foi encerrada no servidor. O login por contingência voltou a ficar fechado (estado ANOMALY até 3 respostas válidas do CMIaM).",
      sourceTable: "iam_link_state",
      sourceId: org,
    });
  });
  return { state: step.snapshot.state };
}
