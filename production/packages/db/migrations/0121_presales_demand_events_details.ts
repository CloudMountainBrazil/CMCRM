import { sql, type Kysely } from "kysely";

/**
 * Obra 2 (catálogo de eventos do PreSales) — `presales_demand_events.details`: os dados do fato
 * que o evento carrega (`documents_count`, `conformity_pct`, `poc_id`…), validados contra a tabela
 * `DETALHES_DO_EVENTO` de `inbound-contract.ts` antes de gravar.
 *
 * `jsonb` NULO, sem default: as linhas já existentes não têm `details`, e os 15 eventos antigos
 * continuam chegando sem ele. Só ADD COLUMN — não reescreve a tabela, não toca a RLS (as quatro
 * policies são por linha, e a coluna nova herda a proteção) nem os grants de tabela.
 *
 * `down()` remove a coluna e, com ela, os `details` já gravados.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table presales_demand_events add column if not exists details jsonb`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table presales_demand_events drop column if exists details`.execute(db);
}
