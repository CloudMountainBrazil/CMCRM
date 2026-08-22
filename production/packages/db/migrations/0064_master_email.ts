import { sql, type Kysely } from "kysely";

/**
 * Fase 9 do plano de produção (doc 14 §8.2, decisão D32) — e-mail mestre por tenant. Fecha
 * §4.3 item 12 no sentido em que a decisão do dono pediu (um responsável designado por
 * instalação), sem tocar a regra de exclusividade de conta operacional por realm — o
 * raciocínio completo está no relatório de fechamento da fase.
 *
 * Papel novo em `users` (`is_master_email`), não entidade separada — reaproveita todo o
 * ciclo de vida que já existe (perfil, equipe, status ativo/inativo/removido) em vez de
 * inventar um segundo conceito de identidade paralelo. `is_master_email` só pode ser
 * `true` junto com `role = 'org_admin'` (CHECK) — o e-mail mestre É quem administra a
 * instalação, não um papel à parte da administração — e existe no máximo um por
 * organização (índice único parcial).
 *
 * Backfill: confirmado no banco de dev antes de escrever esta migration — 2410
 * organizações, todas com exatamente 1 `org_admin`, e todos com `status='ativo'` (hoje o
 * único jeito de virar `org_admin` é o bootstrap da organização; não existe endpoint de
 * promoção) — o próprio admin fundador de cada tenant vira o e-mail mestre por padrão.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("users")
    .addColumn("is_master_email", "boolean", (c) => c.notNull().defaultTo(false))
    .execute();

  await sql`
    update users set is_master_email = true
    where role = 'org_admin' and status = 'ativo'
  `.execute(db);

  await sql`
    alter table users add constraint users_master_email_requires_admin
    check (is_master_email = false or role = 'org_admin')
  `.execute(db);

  await sql`
    create unique index users_master_email_per_org on users(organization_id)
    where is_master_email = true
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists users_master_email_per_org`.execute(db);
  await sql`alter table users drop constraint if exists users_master_email_requires_admin`.execute(
    db,
  );
  await db.schema.alterTable("users").dropColumn("is_master_email").execute();
}
