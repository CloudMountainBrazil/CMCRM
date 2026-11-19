import { sql, type Kysely } from "kysely";

/**
 * F3 do CMIaM, M2-1 (19/11/2026) — `user_sessions.cmiam_sid`: a ponte entre a sessão LOCAL e a
 * sessão central do CMIaM (CMIaM `docs/01-oidc.md` §7.1 e §8).
 *
 * Nulo em toda sessão aberta pelo login local (todas as existentes): a coluna só é preenchida por
 * `AuthService.abrirSessaoCmiam`, depois do `callback` OIDC, e copiada pelo `refresh()`. Serve a
 * UMA coisa: o `backchannel-logout` do CMIaM traz o `sid` central, e `revogarPorCmiamSid` acha por
 * ele as sessões locais a revogar. O `sid` do JWT local continua sendo o `id` da linha — nunca este
 * valor (o guard trata `sid` ausente de `user_sessions` como revogado).
 *
 * `text`, não `uuid`: o formato do `sid` central é do CMIaM, e o produto não o interpreta.
 * Índice parcial: o logout consulta só as linhas que têm o valor, que são minoria.
 *
 * `user_sessions` não tem RLS (0084) e `cmcrm_app` já tem `update` na tabela: nenhum grant novo.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("user_sessions").addColumn("cmiam_sid", "text").execute();
  await sql`create index user_sessions_cmiam_sid_idx on user_sessions (cmiam_sid) where cmiam_sid is not null`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists user_sessions_cmiam_sid_idx`.execute(db);
  await db.schema.alterTable("user_sessions").dropColumn("cmiam_sid").execute();
}
