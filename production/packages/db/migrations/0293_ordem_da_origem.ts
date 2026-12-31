import { sql, type Kysely } from "kysely";

/**
 * Ordem das entregas do CMPCP: o instante do fato (`changed_at`) e a cadeia da proposta
 * (`proposal_chain_id`). Opcionais: quem ainda não manda segue como antes.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table presales_proposal_provenance
    add column changed_at timestamptz, add column chain_id text`.execute(db);
  await sql`alter table presales_demand_project_state add column changed_at timestamptz`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table presales_demand_project_state drop column changed_at`.execute(db);
  await sql`alter table presales_proposal_provenance
    drop column changed_at, drop column chain_id`.execute(db);
}
