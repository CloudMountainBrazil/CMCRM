import { sql, type Kysely } from "kysely";

/**
 * R06 com o produto em `preparing` (decisão do dono, 23/12/2026). A conta de e-mail mestre fica
 * ATIVA depois do R06 (D-6), então `users.status` não barra a senha dela: esta marca, no vínculo,
 * faz o login por senha valer só na janela de emergência, em qualquer modo. Sai quando um R06
 * posterior inativa a conta, ou quando o R03 devolve o acesso.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table iam_account_link add column master_offboarded_at timestamptz`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table iam_account_link drop column master_offboarded_at`.execute(db);
}
