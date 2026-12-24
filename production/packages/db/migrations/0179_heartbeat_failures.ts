import { sql, type Kysely } from "kysely";

/**
 * Falhas seguidas do sinal de vida ao CMSaaS: quantas verificações não deram certo e desde quando.
 * Nulo é zero. O `grant` da 0014 é da tabela inteira e cobre as colunas novas.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table platform_installation_status
    add column if not exists heartbeat_failures bigint,
    add column if not exists heartbeat_failing_since timestamptz`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table platform_installation_status
    drop column if exists heartbeat_failures,
    drop column if exists heartbeat_failing_since`.execute(db);
}
