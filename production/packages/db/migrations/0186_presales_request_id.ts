import { sql, type Kysely } from "kysely";

/** Uma confirmação pode ser repetida pela rede. Demandas históricas e espelhos ficam sem chave. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    alter table presales_demands
      add column client_request_id uuid,
      add column confirmation_digest text,
      add column delivery_key_fingerprint text
  `.execute(db);
  await sql`
    create unique index presales_demands_request_uniq
    on presales_demands (organization_id, opportunity_id, sent_by_user_id, client_request_id)
    where client_request_id is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`drop index if exists presales_demands_request_uniq`.execute(db);
  await sql`alter table presales_demands drop column client_request_id, drop column confirmation_digest, drop column if exists delivery_key_fingerprint`.execute(
    db,
  );
}
