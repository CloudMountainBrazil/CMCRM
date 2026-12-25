import { sql, type Kysely } from "kysely";

/** Responsável por atender o pedido do titular. Só aditiva; a restrição é validada na 0183. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table data_subject_requests add column responsible_user_id uuid`.execute(db);
  await sql`alter table data_subject_requests add constraint data_subject_requests_responsible_fk foreign key (responsible_user_id) references users(id) on delete set null not valid`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table data_subject_requests drop column responsible_user_id`.execute(db);
}
