import { sql, type Kysely } from "kysely";

/**
 * CMIaM F1 — `permission_profiles.data_scope`: o marcador de QUAIS LINHAS o perfil enxerga
 * (eixo independente das capacidades, que governam AÇÃO).
 *
 * - `legacy`: comportamento de antes desta migration — o ramo final do recorte não filtra e o
 *   perfil vê a organização inteira (os 5 perfis de sistema e todo perfil já existente,
 *   inclusive personalizado e `diretor-comercial`).
 * - `own`: só os registros próprios (sem equipe e sem `presales_user_id`). Vale também para
 *   usuário SEM perfil, que é tratado como `own` pelo código.
 *
 * Sequência: `add column ... default 'legacy'` rotula toda linha existente como `legacy` (sem
 * `update` separado); em seguida o default passa a `own`, de modo que perfil criado depois, por
 * qualquer caminho, nasce restrito. Só os perfis de sistema gravam `legacy` explícito.
 *
 * ORDEM DE DEPLOY: esta migration precede o código. Código que lê `data_scope` sem a coluna
 * derruba as consultas dos 14 pontos de recorte.
 *
 * `down()` remove a coluna (e o check); o código anterior volta a ver tudo no ramo final.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table permission_profiles add column data_scope text not null default 'legacy'`.execute(
    db,
  );
  await sql`alter table permission_profiles alter column data_scope set default 'own'`.execute(db);
  await sql`
    alter table permission_profiles
      add constraint permission_profiles_data_scope_check check (data_scope in ('legacy', 'own'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table permission_profiles drop constraint if exists permission_profiles_data_scope_check`.execute(
    db,
  );
  await sql`alter table permission_profiles drop column if exists data_scope`.execute(db);
}
