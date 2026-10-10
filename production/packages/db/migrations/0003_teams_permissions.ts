import { Kysely, sql } from "kysely";

/**
 * Fase 1 (doc 10 §3): identity completo + organizations/users-teams/permissions. Estende
 * `organizations` com os campos coletados no wizard de Setup real (protótipo Fase 5, doc
 * 08), cria `teams` e `permission_profiles` (catálogo global fixo dos 4 perfis do doc 01
 * §13.3-13.6 — não multi-tenant, não RLS: é dado de referência igual para toda instalação,
 * não linha de negócio de um tenant), e estende `users` com o vínculo real a equipe/perfil
 * e o `status` de convite.
 *
 * Achado novo desta fase (registrado no doc 10 §6): a migration 0002 só concede `SELECT`
 * em `organizations` para `cmcrm_app` — criação de organização é deliberadamente uma
 * operação privilegiada, nunca da role de aplicação (doc 06 §7.6). Só que "criar um tenant
 * novo do zero pela UI de Setup" (critério de validação desta fase) não tem NENHUM
 * `organization_id` de contexto ainda para escopar por RLS — não existe wrapper
 * `withTenant()` possível para o próprio ato de criar o tenant. Em vez de rodar esse
 * endpoint com a role `cmcrm_migrator` inteira (dona dos objetos, bypass total de DDL/RLS
 * — superfície de risco desnecessária num processo de API voltado à rede), esta migration
 * cria uma role mínima nova, `cmcrm_bootstrap` (NOSUPERUSER NOBYPASSRLS, só INSERT em
 * `organizations`/`teams`/`users`, nada de UPDATE/DELETE/DDL), usada por um pool de conexão
 * dedicado só para a rota `POST /organizations/bootstrap`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("organizations")
    .addColumn("legal_name", "text")
    .addColumn("tax_id", "text")
    .addColumn("country", "text", (c) => c.notNull().defaultTo("Brasil"))
    .addColumn("timezone", "text", (c) => c.notNull().defaultTo("America/Sao_Paulo"))
    .addColumn("currency", "text", (c) => c.notNull().defaultTo("BRL"))
    .execute();

  // Reference data global (mesmo catálogo para toda instalação, dedicada ou SaaS — ADR
  // 0012) — sem organization_id, sem RLS (não é dado de tenant, é enum rico consultável).
  await db.schema
    .createTable("permission_profiles")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("slug", "text", (c) => c.notNull().unique())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("job_role", "text")
    .addColumn("permissions", "jsonb", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`grant select on permission_profiles to cmcrm_app`.execute(db);

  // Os 4 perfis do doc 01 §13.3-13.6, copiados tal qual de
  // o pacote de dados mockados do Gate E/src/fixtures/organization.ts (doc 10 §2 item 7 — dado
  // real reaproveitado do protótipo, não reinventado).
  await db
    .insertInto("permission_profiles" as never)
    .values([
      {
        slug: "executivo-comercial",
        name: "Executivo Comercial",
        job_role: "Executivo",
        permissions: JSON.stringify([
          { category: "Empresas e Pessoas", level: "Ver, criar, editar" },
          { category: "Oportunidades", level: "Ver, criar, editar" },
          { category: "Valores e margens", level: "Somente as próprias" },
          { category: "Relatórios", level: "Sem acesso", restricted: true },
          { category: "Administração", level: "Sem acesso", restricted: true },
          { category: "Aprovar ações de IA", level: "Apenas das próprias contas" },
        ]),
      },
      {
        slug: "gestor-comercial",
        name: "Gestor Comercial",
        job_role: "Gestora",
        permissions: JSON.stringify([
          { category: "Empresas e Pessoas", level: "Ver, criar, editar (equipe)" },
          { category: "Oportunidades", level: "Ver, criar, editar (equipe)" },
          { category: "Valores e margens", level: "Ver, editar (equipe)" },
          { category: "Relatórios", level: "Ver (equipe)" },
          { category: "Administração", level: "Usuários e pipelines da equipe" },
          { category: "Aprovar ações de IA", level: "Da equipe" },
        ]),
      },
      {
        slug: "pre-vendas",
        name: "Pré-vendas",
        job_role: "Pré-vendas",
        permissions: JSON.stringify([
          { category: "Empresas e Pessoas", level: "Ver (vinculadas)" },
          { category: "Oportunidades", level: "Ver e editar (vinculadas)" },
          { category: "Valores e margens", level: "Sem acesso", restricted: true },
          { category: "Relatórios", level: "Sem acesso", restricted: true },
          { category: "Administração", level: "Sem acesso", restricted: true },
          { category: "Aprovar ações de IA", level: "Sem acesso", restricted: true },
        ]),
      },
      {
        slug: "visualizador",
        name: "Visualizador",
        job_role: null,
        permissions: JSON.stringify([
          { category: "Empresas e Pessoas", level: "Somente leitura" },
          { category: "Oportunidades", level: "Somente leitura" },
          { category: "Valores e margens", level: "Somente leitura" },
          { category: "Relatórios", level: "Somente leitura" },
          { category: "Administração", level: "Sem acesso", restricted: true },
          { category: "Aprovar ações de IA", level: "Sem acesso", restricted: true },
        ]),
      },
    ])
    .execute();

  await db.schema
    .createTable("teams")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("description", "text")
    .addColumn("manager_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema.createIndex("teams_org_idx").on("teams").columns(["organization_id"]).execute();

  await sql`alter table teams enable row level security`.execute(db);
  await sql`alter table teams force row level security`.execute(db);
  await sql`create policy teams_select on teams for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy teams_insert on teams for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy teams_update on teams for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy teams_delete on teams for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on teams to cmcrm_app`.execute(db);

  await db.schema
    .alterTable("users")
    .addColumn("team_id", "uuid", (c) => c.references("teams.id").onDelete("set null"))
    .addColumn("permission_profile_id", "uuid", (c) => c.references("permission_profiles.id"))
    .addColumn("status", "text", (c) => c.notNull().defaultTo("ativo"))
    .execute();

  // A Fase 0 seedou um usuário com role="admin" (seed-dev-tenant.ts) — normaliza para o
  // vocabulário real desta fase antes do CHECK abaixo travar o valor antigo pra sempre.
  await sql`update users set role = 'org_admin' where role = 'admin'`.execute(db);
  await sql`alter table users add constraint users_role_check check (role in ('org_admin', 'member'))`.execute(
    db,
  );
  await sql`alter table users add constraint users_status_check check (status in ('ativo', 'convite-pendente'))`.execute(
    db,
  );

  // Role mínima de bootstrap (doc 10 §6, achado novo desta fase) — só INSERT, nada de
  // UPDATE/DELETE/DDL; nunca superusuário, nunca bypass de RLS (mesma disciplina do
  // ADR 0002 §3.1 aplicada a cmcrm_app). Criada aqui via DO block porque, diferente de
  // cmcrm_app (criada por scripts/bootstrap-roles.ts antes de QUALQUER migration rodar,
  // pois 0002 já precisa dela), esta role só existe a partir desta migration — nenhum
  // script externo depende dela existir mais cedo.
  await sql`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'cmcrm_bootstrap') then
        create role cmcrm_bootstrap nosuperuser nocreatedb nocreaterole nobypassrls login password null;
      end if;
    end
    $$
  `.execute(db);
  // Senha real definida por scripts/bootstrap-roles.ts (mesmo padrão de cmcrm_app,
  // ALTER ROLE ... PASSWORD fora desta migration, nunca hardcoded em código versionado).
  await sql`grant usage on schema public to cmcrm_bootstrap`.execute(db);
  await sql`grant insert on organizations to cmcrm_bootstrap`.execute(db);
  await sql`grant insert on users to cmcrm_bootstrap`.execute(db);
  await sql`grant insert on teams to cmcrm_bootstrap`.execute(db);
  // `organizations` só tinha política de SELECT (0002) — sem uma política de INSERT,
  // FORCE ROW LEVEL SECURITY nega todo insert, mesmo com o GRANT acima. `to cmcrm_bootstrap`
  // restringe a policy só a esta role — cmcrm_app continua sem conseguir inserir
  // organização nenhuma, exatamente como a 0002 documentou como intenção.
  await sql`create policy organizations_bootstrap_insert on organizations for insert to cmcrm_bootstrap with check (true)`.execute(
    db,
  );

  // Leitura privilegiada mínima (só esta role, só `organizations`): o "primeiro acesso"
  // (`GET /organizations/bootstrap-status`, doc 10 §6) precisa responder "já existe alguma
  // organização?" ANTES de qualquer login existir — sem tenant, `current_org_id()` é NULL
  // e a policy normal de SELECT (0002) nunca bate. Só existência de linha, nenhuma outra
  // coluna sensível depende deste caminho.
  await sql`grant select on organizations to cmcrm_bootstrap`.execute(db);
  await sql`create policy organizations_bootstrap_select on organizations for select to cmcrm_bootstrap using (true)`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists organizations_bootstrap_select on organizations`.execute(db);
  await sql`revoke select on organizations from cmcrm_bootstrap`.execute(db);
  await sql`drop policy if exists organizations_bootstrap_insert on organizations`.execute(db);
  await sql`revoke insert on teams from cmcrm_bootstrap`.execute(db);
  await sql`revoke insert on users from cmcrm_bootstrap`.execute(db);
  await sql`revoke insert on organizations from cmcrm_bootstrap`.execute(db);

  await sql`alter table users drop constraint if exists users_status_check`.execute(db);
  await sql`alter table users drop constraint if exists users_role_check`.execute(db);
  await db.schema
    .alterTable("users")
    .dropColumn("status")
    .dropColumn("permission_profile_id")
    .dropColumn("team_id")
    .execute();

  await db.schema.dropTable("teams").execute();

  await sql`revoke select on permission_profiles from cmcrm_app`.execute(db);
  await db.schema.dropTable("permission_profiles").execute();

  await db.schema
    .alterTable("organizations")
    .dropColumn("currency")
    .dropColumn("timezone")
    .dropColumn("country")
    .dropColumn("tax_id")
    .dropColumn("legal_name")
    .execute();
}
