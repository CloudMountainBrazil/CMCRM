import { Kysely, sql } from "kysely";

/**
 * CRM-DISC (dono, 07/12/2026, "Avisar o CRM") — o PreSales descarta um RASCUNHO de proposta que
 * já tinha entregue aqui e manda o evento `proposal_discarded` ({presales_proposal_id, version}).
 *
 * ## Entrada -> processo -> saída
 * 1. `POST /demands/{ref}/events` recebe `proposal_discarded`.
 * 2. `registrarEvento` acha a proposta pela proveniência (demanda + id + versão do contrato) e
 *    grava `proposals.presales_discarded_at`. NADA é apagado: a proposta, os itens, a proveniência,
 *    a trilha de valor e a auditoria continuam onde estavam.
 * 3. Quem lê o "vigente" (BOM aprovado, resumo da oportunidade, valor, inteligência de conta)
 *    ignora a proposta marcada; a aba Propostas a mostra com a etiqueta "Descartado no Pre-Sales".
 *
 * ## Regras
 * - Nulável: nulo é o estado normal e nenhuma linha antiga muda (sem backfill).
 * - É um fato do PreSales, distinto de `archived_at` (ação do usuário do CRM, reversível só pelo
 *   administrador). Reaproveitar o arquivamento misturaria duas origens e deixaria um usuário
 *   desarquivar o que o PreSales descartou.
 *
 * ## Reversão
 * `down()` remove a coluna: a marca se perde; a proposta e o evento (em `presales_demand_events`)
 * ficam.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table proposals add column presales_discarded_at timestamptz null`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table proposals drop column presales_discarded_at`.execute(db);
}
