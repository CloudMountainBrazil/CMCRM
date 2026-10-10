import { Kysely, sql } from "kysely";

/**
 * Fase 2 (doc 10 §3): primeiro dado de negócio real do CRM — `companies`/`people`, dono do
 * módulo `companies`/`people` (doc 10 §2 item 3, nenhum outro módulo consulta estas tabelas
 * direto). Busca full-text real (FTS + pg_trgm + unaccent) reaproveitada tal qual do Gate E,
 * Spike 2 (ADR 0002 §3.7/§4 item 4) — `o spike de banco de dados do Gate E/migrations/
 * 0001_extensions.ts` e `0004_companies.ts` copiados, não reinventados: extensões,
 * `f_unaccent` schema-qualificado (achado do spike: `CREATE INDEX` faz inlining de função
 * IMMUTABLE fora do search_path da sessão, exige `public.unaccent('public.unaccent'::
 * regdictionary, $1)` completo), trigger de `search_vector` (to_tsvector é STABLE, não pode
 * virar coluna GENERATED) e trigger de `updated_at`.
 *
 * `people` não existia no spike (só `companies` foi provado) — mesmo padrão de índice/FTS
 * aplicado por analogia (nome com peso A, cargo/e-mail com peso B). `company_people` é a
 * tabela de vínculo N:N (`PersonCompanyLink` do protótipo, `packages/mock-data/src/types/
 * entities.ts`) — carrega `organization_id` própria (não só via join) para manter a mesma
 * política de RLS direta das demais tabelas de negócio, em vez de RLS por subquery.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create extension if not exists pg_trgm`.execute(db);
  await sql`create extension if not exists unaccent`.execute(db);

  await sql`
    create or replace function f_unaccent(text) returns text as $$
      select public.unaccent('public.unaccent'::regdictionary, $1)
    $$ language sql immutable parallel safe strict
  `.execute(db);

  await sql`
    create or replace function set_updated_at() returns trigger as $$
    begin
      new.updated_at := now();
      return new;
    end;
    $$ language plpgsql
  `.execute(db);

  // --- companies -----------------------------------------------------------------------
  await db.schema
    .createTable("companies")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("legal_name", "text")
    .addColumn("tax_id", "text")
    .addColumn("domain", "text")
    .addColumn("sector", "text", (c) => c.notNull().defaultTo(""))
    .addColumn("segment", "text")
    .addColumn("type", "text", (c) => c.notNull().defaultTo("prospect"))
    .addColumn("owner_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("relationship_status", "text", (c) => c.notNull().defaultTo(""))
    .addColumn("potential", "text")
    .addColumn("last_interaction_at", "timestamptz")
    .addColumn("last_interaction_summary", "text")
    .addColumn("next_action", "text")
    .addColumn("origin", "text")
    .addColumn("tags", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("search_vector", sql`tsvector`)
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("companies_org_created_idx")
    .on("companies")
    .columns(["organization_id", "created_at"])
    .execute();
  await db.schema
    .createIndex("companies_org_name_idx")
    .on("companies")
    .columns(["organization_id", "name"])
    .execute();
  await sql`create index companies_search_vector_idx on companies using gin (search_vector)`.execute(
    db,
  );
  await sql`create index companies_name_trgm_idx on companies using gin (f_unaccent(name) gin_trgm_ops)`.execute(
    db,
  );

  await sql`
    create or replace function companies_search_vector_update() returns trigger as $$
    begin
      new.search_vector :=
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.name, ''))), 'A') ||
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.segment, '') || ' ' || coalesce(new.sector, ''))), 'B') ||
        setweight(to_tsvector('simple', coalesce(new.tax_id, '') || ' ' || coalesce(new.domain, '')), 'C');
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger companies_search_vector_trigger
    before insert or update of name, segment, sector, tax_id, domain on companies
    for each row execute function companies_search_vector_update()
  `.execute(db);
  await sql`
    create trigger companies_set_updated_at
    before update on companies
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table companies enable row level security`.execute(db);
  await sql`alter table companies force row level security`.execute(db);
  await sql`create policy companies_select on companies for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy companies_insert on companies for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`
    create policy companies_update on companies for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`create policy companies_delete on companies for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on companies to cmcrm_app`.execute(db);

  // --- people ----------------------------------------------------------------------------
  await db.schema
    .createTable("people")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("title", "text")
    .addColumn("department", "text")
    .addColumn("emails", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("phones", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("influence", "text")
    .addColumn("decision_role", "text")
    .addColumn("relationship_strength", "text")
    .addColumn("owner_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("last_interaction_at", "timestamptz")
    .addColumn("status", "text", (c) => c.notNull().defaultTo("ativo"))
    .addColumn("search_vector", sql`tsvector`)
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("people_org_created_idx")
    .on("people")
    .columns(["organization_id", "created_at"])
    .execute();
  await db.schema
    .createIndex("people_org_name_idx")
    .on("people")
    .columns(["organization_id", "name"])
    .execute();
  await sql`create index people_search_vector_idx on people using gin (search_vector)`.execute(db);
  await sql`create index people_name_trgm_idx on people using gin (f_unaccent(name) gin_trgm_ops)`.execute(
    db,
  );

  await sql`
    create or replace function people_search_vector_update() returns trigger as $$
    begin
      new.search_vector :=
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.name, ''))), 'A') ||
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.title, ''))), 'B') ||
        setweight(to_tsvector('simple', array_to_string(coalesce(new.emails, '{}'::text[]), ' ')), 'C');
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger people_search_vector_trigger
    before insert or update of name, title, emails on people
    for each row execute function people_search_vector_update()
  `.execute(db);
  await sql`
    create trigger people_set_updated_at
    before update on people
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table people enable row level security`.execute(db);
  await sql`alter table people force row level security`.execute(db);
  await sql`create policy people_select on people for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy people_insert on people for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`
    create policy people_update on people for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`create policy people_delete on people for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on people to cmcrm_app`.execute(db);

  // --- company_people (vínculo N:N, doc mock-data PersonCompanyLink) --------------------
  await db.schema
    .createTable("company_people")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("company_id", "uuid", (c) =>
      c.notNull().references("companies.id").onDelete("cascade"),
    )
    .addColumn("person_id", "uuid", (c) => c.notNull().references("people.id").onDelete("cascade"))
    .addColumn("title", "text")
    .addColumn("department", "text")
    .addColumn("is_current", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("link_type", "text", (c) => c.notNull().defaultTo("funcionario"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint("company_people_pk", ["company_id", "person_id"])
    .execute();

  await db.schema
    .createIndex("company_people_org_idx")
    .on("company_people")
    .columns(["organization_id"])
    .execute();
  await db.schema
    .createIndex("company_people_person_idx")
    .on("company_people")
    .columns(["person_id"])
    .execute();

  await sql`alter table company_people enable row level security`.execute(db);
  await sql`alter table company_people force row level security`.execute(db);
  await sql`create policy company_people_select on company_people for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy company_people_insert on company_people for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy company_people_delete on company_people for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, delete on company_people to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("company_people").execute();
  await db.schema.dropTable("people").execute();
  await db.schema.dropTable("companies").execute();
  await sql`drop function if exists people_search_vector_update()`.execute(db);
  await sql`drop function if exists companies_search_vector_update()`.execute(db);
  await sql`drop function if exists set_updated_at()`.execute(db);
  await sql`drop function if exists f_unaccent(text)`.execute(db);
  await sql`drop extension if exists unaccent`.execute(db);
  await sql`drop extension if exists pg_trgm`.execute(db);
}
