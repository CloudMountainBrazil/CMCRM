import { sql, type Kysely } from "kysely";

/**
 * F3 do CMIaM, correção da revisão de segurança do login e da contingência (19/11/2026).
 *
 * `iam_contingency_limit` (0129) ganha:
 *  - `blocked_until`: até quando o par (identificador, IP) fica em espera depois de passar do limiar
 *    de falhas (doc 02 §6, atraso progressivo de 1 s a 30 s). A tentativa que chega antes é recusada
 *    na hora com 429 + Retry-After, em vez de dormir 30 s com a conexão aberta;
 *  - dois escopos novos: `identifier_ip` (falhas do PAR identificador + IP; o `identifier` puro deixava
 *    qualquer IP atrasar o login de outra pessoa) e `start_ip` (pedidos de `GET /auth/cmiam/start`).
 *
 * `cmcrm_iam_admin` (o papel do comando `cmiam-integration`) ganha SÓ o que `set-mode managed` precisa
 * para derrubar as sessões locais das contas que passam a ser geridas: ler as cinco colunas que o
 * recorte usa e gravar `revoked_at` e `revoked_reason` de `user_sessions` — nenhuma outra coluna
 * (nunca `refresh_token_hash`), nenhum `insert`/`delete`.
 *
 * O escopo `identifier` continua permitido só para não reescrever linhas antigas: ninguém mais o grava
 * e a poda oportunista o apaga em duas janelas.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`grant select (id, organization_id, user_id, cmiam_sid, auth_method, revoked_at), update (revoked_at, revoked_reason) on user_sessions to cmcrm_iam_admin`.execute(
    db,
  );
  await sql`alter table iam_contingency_limit add column blocked_until timestamptz`.execute(db);
  await sql`alter table iam_contingency_limit drop constraint iam_contingency_limit_scope_check`.execute(
    db,
  );
  await sql`alter table iam_contingency_limit add constraint iam_contingency_limit_scope_check
    check (scope in ('ip', 'identifier', 'identifier_ip', 'global', 'start_ip'))`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`revoke select (id, organization_id, user_id, cmiam_sid, auth_method, revoked_at), update (revoked_at, revoked_reason) on user_sessions from cmcrm_iam_admin`.execute(
    db,
  );
  await sql`delete from iam_contingency_limit where scope in ('identifier_ip', 'start_ip')`.execute(
    db,
  );
  await sql`alter table iam_contingency_limit drop constraint iam_contingency_limit_scope_check`.execute(
    db,
  );
  await sql`alter table iam_contingency_limit add constraint iam_contingency_limit_scope_check
    check (scope in ('ip', 'identifier', 'global'))`.execute(db);
  await sql`alter table iam_contingency_limit drop column blocked_until`.execute(db);
}
