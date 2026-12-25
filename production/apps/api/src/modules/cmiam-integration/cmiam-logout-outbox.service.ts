import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { isTlsRejection } from "@cmiam/product-sdk";
import { withScheduler, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { CmiamAuditoria } from "../cmiam-login/cmiam-auditoria.js";
import { CMIAM_OIDC_RUNTIME, type CmiamOidcRuntimeProvider } from "./cmiam-oidc-runtime.js";

/**
 * F3 do CMIaM, M3-2 — a fila do aviso de saída ao `end-session` do CMIaM (doc 01 §8, passo 3).
 *
 * O logout local JÁ apagou a sessão quando chega aqui. A fila existe para o CMIaM saber, mesmo que
 * esteja fora do ar agora: cada `sid` central vira uma linha em `iam_logout_outbox` e o drenador
 * repete com espera crescente (30 s, 1 min, 2 min... teto de 1 h) até `expires_at` (24 h). Passado
 * o prazo a linha vira `expired`, o evento `auth.cmiam.logout_pending` entra em `audit_log` (doc 01
 * §10) e os administradores recebem um alerta no sino (um por volta e organização, com a contagem).
 * As linhas `done` e `expired` são varridas depois de 7 e 30 dias (`varrer`), no máximo uma vez por
 * hora por processo: a fila não cresce sem teto.
 *
 * `204` é a única confirmação (doc 01 §3.1); qualquer outra resposta, falha de rede ou de TLS
 * (pino) deixa o item na fila. Nada da resposta é guardado: só um código curto em `last_error`.
 *
 * Concorrência: o drenador RESERVA as linhas devidas (`for update skip locked` e empurra
 * `next_attempt_at` 2 min à frente) na mesma transação em que as lê. Dois processos, ou o disparo
 * imediato do logout somado ao relógio, não mandam o mesmo aviso duas vezes ao mesmo tempo.
 */
const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;
const LEASE_MS = 2 * 60_000;
const BATCH = 20;
const DEFAULT_INTERVAL_MS = 30_000;
/** Retenção das linhas encerradas: o `done` só serve de prova curta; o `expired`, de rastro para o alerta. */
const RETENCAO_DONE_MS = 7 * 24 * 60 * 60_000;
const RETENCAO_EXPIRED_MS = 30 * 24 * 60 * 60_000;
const INTERVALO_DA_VARREDURA_MS = 60 * 60_000;

export interface VarreduraResult {
  removidas: number;
}

export interface DrainResult {
  sent: number;
  retried: number;
  expired: number;
}

/** Espera antes da tentativa seguinte, dado quantas já falharam (1 = primeira falha). */
export function logoutBackoffMs(failedAttempts: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** Math.max(0, failedAttempts - 1), MAX_DELAY_MS);
}

@Injectable()
export class CmiamLogoutOutboxService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger("CmiamLogoutOutbox");
  private timer: NodeJS.Timeout | undefined;
  private ultimaVarredura = 0;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CMIAM_OIDC_RUNTIME) private readonly runtime: CmiamOidcRuntimeProvider,
    @Inject(CmiamAuditoria) private readonly auditoria: CmiamAuditoria,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.runtime.get()) return;
    const raw = process.env.CMIAM_OUTBOX_DRAIN_INTERVAL_MS;
    const every = raw === undefined ? DEFAULT_INTERVAL_MS : Number(raw);
    if (!Number.isFinite(every) || every <= 0) return;
    this.timer = setInterval(() => {
      this.drainAll().catch((err: unknown) =>
        this.logger.error(
          `falha ao drenar a fila de saída: ${err instanceof Error ? err.name : "erro"}`,
        ),
      );
    }, every);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Enfileira o aviso do `sid` central. Idempotente por (organização, `sid`): sair de novo, ou de
   * outra aba do mesmo login, não duplica a linha nem reabre uma já confirmada.
   */
  async enqueue(organizationId: string, cmiamSid: string): Promise<void> {
    await withTenant(this.db, { organizationId }, (trx) =>
      trx
        .insertInto("iam_logout_outbox")
        .values({
          organization_id: organizationId,
          cmiam_sid: cmiamSid,
          // Relógio do Node, o mesmo que o drenador usa para ler. Com o `now()` do banco (padrão da
          // coluna), um banco adiantado fazia o `kick` pular o aviso até a volta seguinte.
          next_attempt_at: new Date().toISOString(),
        })
        .onConflict((oc) => oc.columns(["organization_id", "cmiam_sid"]).doNothing())
        .execute(),
    );
  }

  /** Dispara uma volta SEM esperar e sem deixar a falha subir: a resposta ao usuário não espera o CMIaM. */
  kick(organizationId: string): void {
    this.drainOrganization(organizationId).catch((err: unknown) =>
      this.logger.error(
        `falha ao enviar o aviso de saída: ${err instanceof Error ? err.name : "erro"}`,
      ),
    );
  }

  /** Todas as organizações com aviso devido. O único trecho cross-tenant lê SÓ `organization_id`. */
  async drainAll(now: Date = new Date()): Promise<DrainResult> {
    const orgs = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("iam_logout_outbox")
        .select("organization_id")
        .distinct()
        .where("status", "=", "pending")
        .where("next_attempt_at", "<=", now)
        .execute(),
    );
    const total: DrainResult = { sent: 0, retried: 0, expired: 0 };
    for (const { organization_id } of orgs) {
      const r = await this.drainOrganization(organization_id, now);
      total.sent += r.sent;
      total.retried += r.retried;
      total.expired += r.expired;
    }
    if (now.getTime() - this.ultimaVarredura >= INTERVALO_DA_VARREDURA_MS) {
      this.ultimaVarredura = now.getTime();
      await this.varrer(now);
    }
    return total;
  }

  /**
   * Apaga as linhas encerradas há tempo bastante: `done` depois de 7 dias, `expired` depois de 30.
   * O único trecho cross-tenant lê SÓ `organization_id` (policy `iam_logout_outbox_select_scheduler`);
   * a exclusão acontece dentro de `withTenant()` de cada organização.
   */
  async varrer(now: Date = new Date()): Promise<VarreduraResult> {
    const corteDone = new Date(now.getTime() - RETENCAO_DONE_MS);
    const corteExpired = new Date(now.getTime() - RETENCAO_EXPIRED_MS);
    const orgs = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("iam_logout_outbox")
        .select("organization_id")
        .distinct()
        .where((eb) =>
          eb.or([
            eb.and([eb("status", "=", "done"), eb("completed_at", "<", corteDone)]),
            eb.and([eb("status", "=", "expired"), eb("completed_at", "<", corteExpired)]),
          ]),
        )
        .execute(),
    );
    let removidas = 0;
    for (const { organization_id } of orgs) {
      const apagadas = await withTenant(this.db, { organizationId: organization_id }, (trx) =>
        trx
          .deleteFrom("iam_logout_outbox")
          .where((eb) =>
            eb.or([
              eb.and([eb("status", "=", "done"), eb("completed_at", "<", corteDone)]),
              eb.and([eb("status", "=", "expired"), eb("completed_at", "<", corteExpired)]),
            ]),
          )
          .returning("id")
          .execute(),
      );
      removidas += apagadas.length;
    }
    return { removidas };
  }

  async drainOrganization(organizationId: string, now: Date = new Date()): Promise<DrainResult> {
    const result: DrainResult = { sent: 0, retried: 0, expired: 0 };
    const runtime = this.runtime.get();

    const due = await withTenant(this.db, { organizationId }, async (trx) => {
      const rows = await trx
        .selectFrom("iam_logout_outbox")
        .select(["id", "cmiam_sid", "attempts", "expires_at"])
        .where("status", "=", "pending")
        .where("next_attempt_at", "<=", now)
        .orderBy("next_attempt_at")
        .limit(BATCH)
        .forUpdate()
        .skipLocked()
        .execute();
      if (rows.length > 0) {
        await trx
          .updateTable("iam_logout_outbox")
          .set({ next_attempt_at: new Date(now.getTime() + LEASE_MS).toISOString() })
          .where(
            "id",
            "in",
            rows.map((r) => r.id),
          )
          .execute();
      }
      return rows;
    });

    const expiradas: string[] = [];
    for (const row of due) {
      if (row.expires_at.getTime() <= now.getTime()) {
        await this.finish(organizationId, row.id, "expired", now, "expired");
        this.logger.warn(
          `auth.cmiam.logout_pending: aviso de saída expirou sem confirmação (organização ${organizationId}, tentativas ${row.attempts})`,
        );
        await this.auditoria.registrar(organizationId, "auth.cmiam.logout_pending", {
          entityTable: "iam_logout_outbox",
          entityId: row.id,
          detalhes: { result: "expired", attempts: row.attempts },
        });
        expiradas.push(row.id);
        result.expired++;
        continue;
      }
      const outcome = await this.send(runtime, row.cmiam_sid);
      if (outcome === "ok") {
        await this.finish(organizationId, row.id, "done", now, null);
        result.sent++;
      } else {
        const attempts = row.attempts + 1;
        await withTenant(this.db, { organizationId }, (trx) =>
          trx
            .updateTable("iam_logout_outbox")
            .set({
              attempts,
              next_attempt_at: new Date(now.getTime() + logoutBackoffMs(attempts)).toISOString(),
              last_error: outcome,
            })
            .where("id", "=", row.id)
            .execute(),
        );
        result.retried++;
      }
    }
    if (expiradas.length > 0) await this.alertarExpiradas(organizationId, expiradas);
    return result;
  }

  /** Um alerta no sino por volta e organização, com a contagem; sem `sid`, que é identificador de sessão. */
  private async alertarExpiradas(organizationId: string, ids: string[]): Promise<void> {
    await this.auditoria.alertar(organizationId, {
      title: "Saída do login único não confirmada",
      body:
        ids.length === 1
          ? "Um aviso de saída ao CMIaM não foi confirmado em 24 h. A sessão local já foi encerrada, mas a sessão central pode continuar aberta."
          : `${ids.length} avisos de saída ao CMIaM não foram confirmados em 24 h. As sessões locais já foram encerradas, mas as sessões centrais podem continuar abertas.`,
      sourceTable: "iam_logout_outbox",
      sourceId: ids[0]!,
    });
  }

  /** `ok` só para 204; senão um código curto (`not_configured`, `http_503`, `transport`, `tls`). */
  private async send(
    runtime: ReturnType<CmiamOidcRuntimeProvider["get"]>,
    cmiamSid: string,
  ): Promise<string> {
    if (!runtime) return "not_configured";
    try {
      const res = await runtime.oidc.endSession(cmiamSid);
      return res.status === 204 ? "ok" : `http_${res.status}`;
    } catch (err) {
      if (isTlsRejection(err)) {
        this.logger.error("auth.cmiam.logout_pending: canal com o CMIaM recusado por TLS ou pino");
        return "tls";
      }
      return "transport";
    }
  }

  private async finish(
    organizationId: string,
    id: string,
    status: "done" | "expired",
    now: Date,
    lastError: string | null,
  ): Promise<void> {
    await withTenant(this.db, { organizationId }, (trx) =>
      trx
        .updateTable("iam_logout_outbox")
        .set({ status, completed_at: now.toISOString(), last_error: lastError })
        .where("id", "=", id)
        .execute(),
    );
  }
}
