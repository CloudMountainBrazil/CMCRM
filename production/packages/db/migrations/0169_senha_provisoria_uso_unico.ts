import { sql, type Kysely } from "kysely";

/**
 * Senha provisória vale para uma entrada só: `provisional_used_at` marca que ela já abriu sessão.
 * Senha nova zera a marca. O prazo não precisa de coluna (conta de `password_changed_at`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table users add column provisional_used_at timestamptz`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table users drop column provisional_used_at`.execute(db);
}
