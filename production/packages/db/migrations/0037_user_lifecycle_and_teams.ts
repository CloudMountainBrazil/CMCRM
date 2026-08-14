import { Kysely, sql } from "kysely";

/**
 * Fase 1 do plano de produção (doc 14 §2): ciclo de vida real de usuário e de equipe.
 *
 * Até aqui `users.status` só aceitava `ativo`/`convite-pendente` (CHECK da migration 0003) e
 * não existia endpoint nenhum de desativação — não era possível desligar um funcionário, que
 * é o bloqueador de compliance nº 1 do doc 14 §4.1.
 *
 * Dois estados novos, com significados deliberadamente diferentes:
 * - `inativo`: reversível. O usuário perde a sessão (revogada no Keycloak), fica desabilitado
 *   lá, deixa de autenticar aqui (`JwtAuthGuard` recusa token válido de usuário não ativo) e
 *   some das listas de atribuição — mas a linha, o e-mail e todo o histórico continuam
 *   intactos, e "reativar" desfaz tudo.
 * - `removido`: terminal. A conta é apagada do Keycloak e os dados pessoais da linha
 *   (nome/e-mail/telefone/cargo) são substituídos por marcadores. A LINHA continua existindo
 *   de propósito: `users.id` é FK de ~20 colunas históricas (`owner_user_id`,
 *   `created_by_user_id`, `audit_log.actor_user_id`…) e apagá-la de verdade transformaria
 *   todo o histórico em `null`, destruindo justamente a trilha que a LGPD exige preservar
 *   sobre QUEM fez o quê. É o mesmo raciocínio de anonimização usado para contatos na
 *   migration 0038.
 *
 * `users_org_email_key` (único por organização+e-mail) continua valendo — por isso o e-mail
 * anonimizado carrega o próprio `id` (`removido+<uuid>@…`), nunca um valor fixo que colidiria
 * no segundo usuário removido da mesma organização.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table users drop constraint if exists users_status_check`.execute(db);
  await sql`alter table users add constraint users_status_check check (status in ('ativo', 'convite-pendente', 'inativo', 'removido'))`.execute(
    db,
  );

  await db.schema
    .alterTable("users")
    .addColumn("deactivated_at", "timestamptz")
    .addColumn("deactivated_by_user_id", "uuid", (c) =>
      c.references("users.id").onDelete("set null"),
    )
    .addColumn("deactivation_reason", "text")
    .addColumn("removed_at", "timestamptz")
    .addColumn("removed_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .execute();

  await sql`create index users_org_status_idx on users (organization_id, status)`.execute(db);

  // Equipes: renomear/trocar gestor já eram possíveis no schema (faltava só endpoint), mas
  // "desativar" não — e excluir uma equipe com membros nunca teve regra. `is_active` segue
  // exatamente o mesmo idioma já usado em `stages` (migration 0033): não esconde histórico,
  // só impede que a equipe seja destino de uma nova atribuição.
  await db.schema
    .alterTable("teams")
    .addColumn("is_active", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("teams").dropColumn("updated_at").dropColumn("is_active").execute();

  await sql`drop index if exists users_org_status_idx`.execute(db);
  await db.schema
    .alterTable("users")
    .dropColumn("removed_by_user_id")
    .dropColumn("removed_at")
    .dropColumn("deactivation_reason")
    .dropColumn("deactivated_by_user_id")
    .dropColumn("deactivated_at")
    .execute();

  // Volta ao domínio antigo do CHECK — qualquer linha em estado novo precisa ser normalizada
  // antes, senão o constraint não pode ser recriado.
  await sql`update users set status = 'ativo' where status in ('inativo', 'removido')`.execute(db);
  await sql`alter table users drop constraint if exists users_status_check`.execute(db);
  await sql`alter table users add constraint users_status_check check (status in ('ativo', 'convite-pendente'))`.execute(
    db,
  );
}
