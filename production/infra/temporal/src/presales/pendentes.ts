import { resolvePairKey, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { organizacoesAgendadas } from "../shared/scheduled-organizations.js";
import {
  atualizarDemandaNoPresales,
  cancelarDemandaNoPresales,
  expurgarNoPresales,
  marcarCancelamentoEsgotado,
} from "./delivery.js";
import { PortaIndisponivelError } from "./port-client.js";

/**
 * LOTE17 — o que ficou preso sai sozinho, a cada heartbeat. Idempotente: só olha o que não tem
 * recibo, e cada item vai com a mesma identidade do primeiro envio (chave da atualização, demanda
 * do cancelamento, documento do expurgo). Mensagens, avisos de esquecimento e a lista de verticais
 * têm a própria rotina no mesmo heartbeat.
 */

/** Antes disto o workflow do pedido ainda pode estar tentando. */
const ESPERA_MS = 10 * 60_000;

/** Aprovados sem resposta do CMPCP: inclui as linhas presas antes deste conserto. */
export async function reenviarCancelamentosPresos(db: Kysely<Database>): Promise<number> {
  const antes = new Date(Date.now() - ESPERA_MS).toISOString();
  let feitos = 0;
  for (const { id: organizationId } of await organizacoesAgendadas(db)) {
    const presos = await withTenant(db, { organizationId }, (trx) =>
      trx
        .selectFrom("presales_demand_cancellations as c")
        .innerJoin("presales_demands as d", "d.id", "c.demand_id")
        .select("c.id")
        .where("c.status", "=", "aprovado")
        .where("c.sent_at", "is", null)
        .where("c.acknowledged_at", "is", null)
        .where("c.decided_at", "<", antes as never)
        .where("d.delivery_status", "=", "entregue")
        .where((eb) =>
          eb.or([
            eb("d.remote_status", "is", null),
            eb("d.remote_status", "not in", ["returned", "cancelled", "completed"]),
          ]),
        )
        // Só o pedido aprovado mais novo de cada demanda.
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom("presales_demand_cancellations as n")
                .select("n.id")
                .whereRef("n.demand_id", "=", "c.demand_id")
                .where("n.status", "=", "aprovado")
                .whereRef("n.decided_at", ">", "c.decided_at"),
            ),
          ),
        )
        .orderBy("c.decided_at", "asc")
        .limit(50)
        .execute(),
    );
    for (const { id: cancellationId } of presos) {
      const pedido = { organizationId, cancellationId };
      try {
        if ((await cancelarDemandaNoPresales(db, pedido)).ok) feitos++;
      } catch (erro) {
        if (!(erro instanceof PortaIndisponivelError)) throw erro;
        await marcarCancelamentoEsgotado(db, { ...pedido, causa: erro.message });
        return feitos; // CMPCP fora: o próximo heartbeat tenta.
      }
    }
  }
  return feitos;
}

/** Atualizações sem recibo nem recusa, na ordem em que nasceram. */
export async function reenviarAtualizacoesPresas(db: Kysely<Database>): Promise<number> {
  const antes = new Date(Date.now() - ESPERA_MS).toISOString();
  let feitas = 0;
  for (const { id: organizationId } of await organizacoesAgendadas(db)) {
    const presas = await withTenant(db, { organizationId }, (trx) =>
      trx
        .selectFrom("presales_update_sends")
        .select(["demand_id as demandId", "idempotency_key as idempotencyKey", "body as corpo"])
        .where("sent_at", "is", null)
        .where("refused", "=", false)
        .where("created_at", "<", antes as never)
        .orderBy("created_at", "asc")
        .limit(50)
        .execute(),
    );
    for (const item of presas) {
      try {
        if ((await atualizarDemandaNoPresales(db, { organizationId, ...item })).ok) feitas++;
      } catch (erro) {
        if (!(erro instanceof PortaIndisponivelError)) throw erro;
        return feitas;
      }
    }
  }
  return feitas;
}

export async function reenviarExpurgosPresos(db: Kysely<Database>): Promise<number> {
  const ids = new Set<string>();
  for (const { id: organizationId } of await organizacoesAgendadas(db)) {
    const linhas = await withTenant(db, { organizationId }, (trx) =>
      trx
        .selectFrom("presales_demand_documents")
        .select("purge_pending_id as id")
        .where("purge_pending_id", "is not", null)
        .limit(500)
        .execute(),
    );
    for (const l of linhas) ids.add(l.id!);
  }
  if (ids.size === 0) return 0;
  const r = await expurgarNoPresales(db, {
    reason: "retention",
    targets: [...ids].map((crm_id) => ({ kind: "document" as const, crm_id })),
  });
  return r.ok ? ids.size : 0;
}

/** Uma fila que falha não derruba as outras nem o heartbeat. */
export async function reenviarEnviosPresos(
  db: Kysely<Database>,
  avisar: (fila: string, erro: string) => void,
): Promise<void> {
  if (!(await resolvePairKey(db))) return;
  const filas = {
    cancelamentos: reenviarCancelamentosPresos,
    atualizacoes: reenviarAtualizacoesPresas,
    expurgos: reenviarExpurgosPresos,
  };
  for (const [fila, reenviar] of Object.entries(filas)) {
    try {
      await reenviar(db);
    } catch (erro) {
      avisar(fila, erro instanceof Error ? erro.name : "erro");
    }
  }
}
