import { Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("companies")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) => c.notNull().references("organizations.id").onDelete("cascade"))
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("segment", "text")
    .addColumn("cnpj", "text")
    .addColumn("owner_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("pipeline_value", sql`numeric(14,2)`)
    .addColumn("search_vector", sql`tsvector`)
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  // Índices sempre começando por organization_id (doc 06 §7.6) — toda query de listagem
  // real do app filtra por tenant primeiro, e o planner precisa disso na frente do índice.
  await db.schema.createIndex("companies_org_created_idx").on("companies").columns(["organization_id", "created_at"]).execute();
  await db.schema.createIndex("companies_org_name_idx").on("companies").columns(["organization_id", "name"]).execute();
  await sql`create index companies_search_vector_idx on companies using gin (search_vector)`.execute(db);
  // pg_trgm sobre o nome sem acento: tolera erro de digitação e busca parcial (doc 06 §8.3).
  await sql`create index companies_name_trgm_idx on companies using gin (f_unaccent(name) gin_trgm_ops)`.execute(db);

  // to_tsvector(regconfig, text) é STABLE, não pode entrar em coluna GENERATED (exige
  // IMMUTABLE) — por isso o vetor é mantido por trigger, padrão consolidado do Postgres
  // para FTS com dicionário nomeado (doc 06 §8.2).
  await sql`
    create or replace function companies_search_vector_update() returns trigger as $$
    begin
      new.search_vector :=
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.name, ''))), 'A') ||
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.segment, ''))), 'B') ||
        setweight(to_tsvector('simple', coalesce(new.cnpj, '')), 'C');
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger companies_search_vector_trigger
    before insert or update of name, segment, cnpj on companies
    for each row execute function companies_search_vector_update()
  `.execute(db);

  await sql`
    create or replace function set_updated_at() returns trigger as $$
    begin
      new.updated_at := now();
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger companies_set_updated_at
    before update on companies
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table companies enable row level security`.execute(db);
  await sql`alter table companies force row level security`.execute(db);
  await sql`create policy companies_select on companies for select using (organization_id = current_org_id())`.execute(db);
  await sql`create policy companies_insert on companies for insert with check (organization_id = current_org_id())`.execute(db);
  await sql`
    create policy companies_update on companies for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`create policy companies_delete on companies for delete using (organization_id = current_org_id())`.execute(db);

  await sql`grant select, insert, update, delete on companies to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("companies").execute();
  await sql`drop function if exists set_updated_at()`.execute(db);
  await sql`drop function if exists companies_search_vector_update()`.execute(db);
}
