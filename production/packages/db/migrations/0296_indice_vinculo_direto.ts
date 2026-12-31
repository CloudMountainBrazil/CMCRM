import { sql, type Kysely } from "kysely";

/**
 * Índice da procura do vínculo direto entre licitação e oportunidade (`oportunidadesDiretas`), feita
 * por evento na fila de fornecedores, no Radar, no lead à mão e na retenção.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`create index supplier_direct_link_idx on supplier_events (organization_id, bid_id)
    where state = 'approved' and lead_id is null and opportunity_id is not null`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index supplier_direct_link_idx`.execute(db);
}
