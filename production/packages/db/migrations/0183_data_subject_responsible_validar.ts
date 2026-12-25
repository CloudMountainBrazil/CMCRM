import { sql, type Kysely } from "kysely";

/** Valida a restrição que a 0182 cria como `not valid`. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table data_subject_requests validate constraint data_subject_requests_responsible_fk`.execute(
    db,
  );
}

/** Nada a desfazer: a volta da 0182 derruba a coluna e a restrição. */
export async function down(): Promise<void> {}
