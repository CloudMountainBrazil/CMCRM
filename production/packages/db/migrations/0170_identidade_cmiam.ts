import { sql, type Kysely } from "kysely";

/**
 * O que a tela de Usuários mostra do CMIaM (22/12/2026, ESPEC-F1 (d)): situação, segundo fator e
 * origem (R02/R03, campo `identity`), de onde a pessoa autenticou (`auth_source` do login) e o
 * último acesso a ESTE produto. Tudo anulável: sem o dado, a tela diz "Não informado".
 * Fica no vínculo, e não em `users`: o gatilho de auditoria de `users` gravaria uma linha por login.
 *
 * `cmcrm_iam_admin` ganha `select (name)` em `users` para a lista de quem perde o acesso na virada.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    alter table iam_account_link
      add column last_login_at timestamptz,
      add column identity_status text
        check (identity_status in ('invited', 'active', 'suspended', 'disabled')),
      add column identity_mfa_enrolled boolean,
      add column identity_origin text
        check (identity_origin in ('invite', 'directory', 'product_import', 'temporary_password')),
      add column auth_source text check (auth_source in ('cmiam', 'directory'))
  `.execute(db);
  await sql`grant select (name) on users to cmcrm_iam_admin`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`revoke select (name) on users from cmcrm_iam_admin`.execute(db);
  await sql`
    alter table iam_account_link
      drop column identity_status,
      drop column identity_mfa_enrolled,
      drop column identity_origin,
      drop column auth_source,
      drop column last_login_at
  `.execute(db);
}
