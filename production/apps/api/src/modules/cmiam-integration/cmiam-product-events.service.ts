import { createHash } from "node:crypto";
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { ChannelError, ProductChannel, type ProductEvent } from "@cmiam/product-sdk";
import { withScheduler, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { CmiamOidcService } from "../cmiam-login/cmiam-oidc.service.js";

/**
 * F4 do CMIaM, C5 — o drenador de P07: entrega `iam_event_outbox` ao `product_event_inbox` do CMIaM
 * (`POST /internal/v1/product-events`, doc 03 §P07).
 *
 * P07 só ANTECIPA. R08 e R10 seguem como fonte de verdade, então a entrega que falha nunca barra
 * nada: o evento fica na fila, com espera crescente (30 s até 1 h), e para de ser tentado 7 dias
 * depois de criado (o desligamento aparece na próxima leitura de R08 de qualquer forma). Em lotes de
 * até 200 (o teto da rota), pelo `ProductChannel` sobre o MESMO `OidcClient` do login único: o `fetch`
 * com CA e pino que as demais chamadas ao CMIaM usam, nunca outro transporte.
 *
 * Idempotência: o `event_id` é único no CMIaM (`created` na primeira vez, `unchanged` depois); a
 * `idempotency_key` do lote é DETERMINÍSTICA (sai dos `event_id`, em ordem fixa), então reenviar o
 * mesmo lote repete a chave e os mesmos bytes. Item sem resposta, ou falha de transporte, segue na fila.
 *
 * Concorrência: como a fila de saída, RESERVA as linhas devidas (`for update skip locked` e empurra
 * `next_attempt_at` 2 min) na transação em que as lê. Só ids e códigos viajam; nada de nome nem
 * e-mail, e a resposta do CMIaM nunca é guardada: só um código curto em `last_error`.
 */
const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;
const LEASE_MS = 2 * 60_000;
const BATCH = 200;
const DEFAULT_INTERVAL_MS = 30_000;
/** Depois disso o evento não é mais tentado: R08 e R10 já dizem o que ele anteciparia. */
const PRAZO_DO_EVENTO_MS = 7 * 24 * 60 * 60_000;
/** Retenção do que já foi entregue (ou venceu); alinhada a `security_event` e D-14 (90 dias). */
const RETENCAO_MS = 90 * 24 * 60 * 60_000;
const INTERVALO_DA_VARREDURA_MS = 60 * 60_000;

export interface ProductEventsDrain {
  sent: number;
  retried: number;
}

/** Espera antes da tentativa seguinte, dado quantas já falharam (1 = primeira falha). */
export function productEventsBackoffMs(failedAttempts: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** Math.max(0, failedAttempts - 1), MAX_DELAY_MS);
}

/** Código curto da falha (`http_503`, `transport`, `tls`): nunca corpo de resposta. */
function codigoDaFalha(erro: unknown): string {
  if (erro instanceof ChannelError) return erro.status > 0 ? `http_${erro.status}` : erro.kind;
  return erro instanceof Error ? erro.name : "erro";
}

@Injectable()
export class CmiamProductEventsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger("CmiamProductEvents");
  private timer: NodeJS.Timeout | undefined;
  private ultimaVarredura = 0;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CmiamOidcService) private readonly oidc: CmiamOidcService,
  ) {}

  onApplicationBootstrap(): void {
    const raw = process.env.CMIAM_EVENTS_DRAIN_INTERVAL_MS;
    const every = raw === undefined ? DEFAULT_INTERVAL_MS : Number(raw);
    if (!Number.isFinite(every) || every <= 0) return;
    this.timer = setInterval(() => {
      this.drainAll().catch((err: unknown) =>
        this.logger.error(
          `falha ao drenar os eventos do produto: ${err instanceof Error ? err.name : "erro"}`,
        ),
      );
    }, every);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Todas as organizações com evento devido. O único trecho cross-tenant lê SÓ `organization_id`. */
  async drainAll(now: Date = new Date()): Promise<ProductEventsDrain> {
    const total: ProductEventsDrain = { sent: 0, retried: 0 };
    if (this.oidc.client()) {
      const orgs = await withScheduler(this.db, (trx) =>
        trx
          .selectFrom("iam_event_outbox")
          .select("organization_id")
          .distinct()
          .where("sent_at", "is", null)
          .where("next_attempt_at", "<=", now)
          .where("created_at", ">", new Date(now.getTime() - PRAZO_DO_EVENTO_MS))
          .execute(),
      );
      for (const { organization_id } of orgs) {
        const r = await this.drainOrganization(organization_id, now);
        total.sent += r.sent;
        total.retried += r.retried;
      }
    }
    if (now.getTime() - this.ultimaVarredura >= INTERVALO_DA_VARREDURA_MS) {
      this.ultimaVarredura = now.getTime();
      await this.varrer(now);
    }
    return total;
  }

  /**
   * Apaga o que passou de 90 dias, entregue ou vencido. Um `local_deactivation` ainda não encerrado
   * (`cleared_at` nulo) fica: é a origem do desligamento que a reativação por R03 consulta.
   */
  async varrer(now: Date = new Date()): Promise<{ removidas: number }> {
    const corte = new Date(now.getTime() - RETENCAO_MS);
    const orgs = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("iam_event_outbox")
        .select("organization_id")
        .distinct()
        .where("created_at", "<", corte)
        .execute(),
    );
    let removidas = 0;
    for (const { organization_id } of orgs) {
      const apagadas = await withTenant(this.db, { organizationId: organization_id }, (trx) =>
        trx
          .deleteFrom("iam_event_outbox")
          .where("created_at", "<", corte)
          .where((eb) =>
            eb.or([eb("event_type", "<>", "local_deactivation"), eb("cleared_at", "is not", null)]),
          )
          .returning("id")
          .execute(),
      );
      removidas += apagadas.length;
    }
    return { removidas };
  }

  async drainOrganization(
    organizationId: string,
    now: Date = new Date(),
  ): Promise<ProductEventsDrain> {
    const result: ProductEventsDrain = { sent: 0, retried: 0 };
    const client = this.oidc.client();
    if (!client) return { sent: 0, retried: 0 };

    const due = await withTenant(this.db, { organizationId }, async (trx) => {
      const rows = await trx
        .selectFrom("iam_event_outbox")
        .select([
          "id",
          "event_id",
          "event_type",
          "local_user_id",
          "actor_local_user_id",
          "occurred_at",
          "payload",
          "attempts",
        ])
        .where("sent_at", "is", null)
        .where("next_attempt_at", "<=", now)
        .where("created_at", ">", new Date(now.getTime() - PRAZO_DO_EVENTO_MS))
        .orderBy("occurred_at")
        .orderBy("event_id")
        .limit(BATCH)
        .forUpdate()
        .skipLocked()
        .execute();
      if (rows.length > 0) {
        await trx
          .updateTable("iam_event_outbox")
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
    if (due.length === 0) return { sent: 0, retried: 0 };

    const events: ProductEvent[] = due.map((r) => ({
      event_id: r.event_id,
      event_type: r.event_type as ProductEvent["event_type"],
      local_user_id: r.local_user_id,
      actor_local_user_id: r.actor_local_user_id,
      occurred_at: new Date(r.occurred_at).toISOString(),
      payload: r.payload as ProductEvent["payload"],
    }));
    const chave = `p07-${createHash("sha256")
      .update(`cmcrm-p07-v1|${organizationId}|${events.map((e) => e.event_id).join(",")}`)
      .digest("hex")
      .slice(0, 48)}`;

    let confirmados = new Set<string>();
    let falha = "no_result";
    try {
      const resposta = await new ProductChannel(client).productEvents({
        idempotencyKey: chave,
        events,
      });
      confirmados = new Set(
        resposta.item_result
          .filter((i) => i.outcome === "created" || i.outcome === "unchanged")
          .map((i) => i.item_ref),
      );
    } catch (erro) {
      // Rede, TLS, pino, 5xx: o lote inteiro segue na fila e a próxima volta reenvia, com a mesma chave.
      falha = codigoDaFalha(erro);
      this.logger.warn(`cmiam.product_events_indisponivel: ${falha}`);
    }

    await withTenant(this.db, { organizationId }, async (trx) => {
      for (const row of due) {
        if (confirmados.has(row.event_id)) {
          await trx
            .updateTable("iam_event_outbox")
            .set({ sent_at: now.toISOString(), last_error: null })
            .where("id", "=", row.id)
            .execute();
          result.sent++;
        } else {
          const attempts = row.attempts + 1;
          await trx
            .updateTable("iam_event_outbox")
            .set({
              attempts,
              next_attempt_at: new Date(
                now.getTime() + productEventsBackoffMs(attempts),
              ).toISOString(),
              last_error: falha,
            })
            .where("id", "=", row.id)
            .execute();
          result.retried++;
        }
      }
    });
    return result;
  }
}
