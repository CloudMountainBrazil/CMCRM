import { sql, type Kysely } from "kysely";

/**
 * Motivo de qualificar ou descartar um lead (dono, 24/12/2026). Texto livre sobre uma pessoa:
 * sai na eliminação de titular (`PrivacyService.anonymizeLead`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table leads add column status_reason text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table leads drop column status_reason`.execute(db);
}
