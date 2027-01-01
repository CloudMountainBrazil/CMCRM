import { sql, type Kysely } from "kysely";

/** LOTE15: o que chegou do CMSaaS sem a assinatura exigida, para a tela de Subscrição dizer. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table platform_installation_status add column cmsaas_unsigned jsonb`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table platform_installation_status drop column cmsaas_unsigned`.execute(db);
}
