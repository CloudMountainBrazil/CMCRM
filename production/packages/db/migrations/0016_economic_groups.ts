import { Kysely, sql } from "kysely";

/**
 * `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md` Fase 1: "Grupos econômicos" existia no
 * nav do protótipo (`a tela navegável de validação do Gate E/src/shell/nav.ts`) apontando para `/app/groups` sem
 * NENHUM módulo de backend nos 27 do Gate F — confirmado por grep antes desta fase começar.
 * Decisão do proprietário do produto: construir o módulo completo, modelo cheio do
 * `docs/CMCRM_01_CONCEITO_MODELO_FUNCIONAL_E_PERMISSOES_v1.0.md` §7.4 (não o subconjunto
 * reduzido que o protótipo/mock-data usava, `EconomicGroup` em `entities.ts`, que já
 * omitia empresa controladora/regiões/receita estimada/responsável/notas/tags/última
 * revisão e todas as 6 relações).
 *
 * Reaproveita `f_unaccent`/`set_updated_at` (migration 0004) e `audit_log_capture()`
 * (migration 0013, tabela `economic_groups` tem `id` próprio, usa a função genérica —
 * não precisa da variante `_company_people`) — nenhuma função nova criada.
 *
 * Relacionamentos do doc 01 §7.4 e como cada um foi resolvido (doc 10 §2 item 3, regra
 * absoluta de módulo dono — nenhum SELECT direto neste módulo em tabela de outro):
 * - empresas: `companies.economic_group_id` (nova FK, nullable — nem toda empresa pertence
 *   a um grupo). Escrita só via `CompaniesService.update()`, nunca UPDATE direto aqui.
 * - pessoas estratégicas: tabela nova `economic_group_key_people` (curadoria explícita do
 *   responsável, não um filtro automático por `people.influence` — o doc 01 trata como
 *   relação deliberada, não herdada de `company_people`). Esta tabela É dona deste módulo.
 * - oportunidades/atividades/documentos: SEM coluna nova — `EconomicGroupsService` chama
 *   `OpportunitiesService.list()`/`ActivitiesService.list()`/`DocumentsService.list()`
 *   (métodos públicos já existentes) e filtra em memória pelas empresas do grupo, mesmo
 *   padrão já usado por `AnalyticsService` (Fase 11) para compor dado de módulos alheios.
 * - inteligência de conta: SEM feature de IA nova (evitaria exatamente o que a Fase 1 do
 *   doc 12 proíbe — "nenhum módulo novo é criado silenciosamente"); implementado como
 *   painel agregado de dado já real (pipeline aberto, contagem de riscos, pessoas-chave,
 *   atividade recente) — decisão registrada em doc 12 §6, não uma interpretação silenciosa.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("economic_groups")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("controlling_company_id", "uuid", (c) =>
      c.references("companies.id").onDelete("set null"),
    )
    .addColumn("sector", "text", (c) => c.notNull().defaultTo(""))
    .addColumn("regions", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("estimated_revenue", "numeric")
    // 'alto' | 'medio' | 'baixo', opcional — mesma convenção livre de companies.potential.
    .addColumn("potential", "text")
    .addColumn("classification", "text")
    .addColumn("responsible_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("summary", "text")
    .addColumn("risks", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("notes", "text")
    .addColumn("tags", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("last_reviewed_at", "timestamptz")
    .addColumn("search_vector", sql`tsvector`)
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("economic_groups_org_created_idx")
    .on("economic_groups")
    .columns(["organization_id", "created_at"])
    .execute();
  await db.schema
    .createIndex("economic_groups_org_name_idx")
    .on("economic_groups")
    .columns(["organization_id", "name"])
    .execute();
  await sql`create index economic_groups_search_vector_idx on economic_groups using gin (search_vector)`.execute(
    db,
  );
  await sql`create index economic_groups_name_trgm_idx on economic_groups using gin (f_unaccent(name) gin_trgm_ops)`.execute(
    db,
  );

  await sql`
    create or replace function economic_groups_search_vector_update() returns trigger as $$
    begin
      new.search_vector :=
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.name, ''))), 'A') ||
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.sector, '') || ' ' || coalesce(new.classification, ''))), 'B');
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger economic_groups_search_vector_trigger
    before insert or update of name, sector, classification on economic_groups
    for each row execute function economic_groups_search_vector_update()
  `.execute(db);
  await sql`
    create trigger economic_groups_set_updated_at
    before update on economic_groups
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table economic_groups enable row level security`.execute(db);
  await sql`alter table economic_groups force row level security`.execute(db);
  await sql`create policy economic_groups_select on economic_groups for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy economic_groups_insert on economic_groups for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`
    create policy economic_groups_update on economic_groups for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`create policy economic_groups_delete on economic_groups for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on economic_groups to cmcrm_app`.execute(db);

  await sql`
    create trigger audit_economic_groups after insert or update or delete on economic_groups
    for each row execute function audit_log_capture()
  `.execute(db);

  // --- economic_group_key_people (pessoas estratégicas, curadoria explícita) --------------
  await db.schema
    .createTable("economic_group_key_people")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("economic_group_id", "uuid", (c) =>
      c.notNull().references("economic_groups.id").onDelete("cascade"),
    )
    .addColumn("person_id", "uuid", (c) => c.notNull().references("people.id").onDelete("cascade"))
    .addColumn("note", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("economic_group_key_people_group_person_uq", [
      "economic_group_id",
      "person_id",
    ])
    .execute();

  await db.schema
    .createIndex("economic_group_key_people_org_idx")
    .on("economic_group_key_people")
    .columns(["organization_id"])
    .execute();
  await db.schema
    .createIndex("economic_group_key_people_group_idx")
    .on("economic_group_key_people")
    .columns(["economic_group_id"])
    .execute();

  await sql`alter table economic_group_key_people enable row level security`.execute(db);
  await sql`alter table economic_group_key_people force row level security`.execute(db);
  await sql`create policy economic_group_key_people_select on economic_group_key_people for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy economic_group_key_people_insert on economic_group_key_people for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy economic_group_key_people_delete on economic_group_key_people for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, delete on economic_group_key_people to cmcrm_app`.execute(db);

  await sql`
    create trigger audit_economic_group_key_people after insert or update or delete on economic_group_key_people
    for each row execute function audit_log_capture()
  `.execute(db);

  // --- companies.economic_group_id (relação empresa -> grupo, escrita só via CompaniesService) --
  await db.schema
    .alterTable("companies")
    .addColumn("economic_group_id", "uuid", (c) =>
      c.references("economic_groups.id").onDelete("set null"),
    )
    .execute();
  await db.schema
    .createIndex("companies_org_economic_group_idx")
    .on("companies")
    .columns(["organization_id", "economic_group_id"])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("companies").dropColumn("economic_group_id").execute();
  await db.schema.dropTable("economic_group_key_people").execute();
  await db.schema.dropTable("economic_groups").execute();
  await sql`drop function if exists economic_groups_search_vector_update()`.execute(db);
}
