import { Kysely, sql } from "kysely";

/**
 * U-CRMB-22 onda 1 — opções de um campo `field_type = 'select'`. Referenciada por ID em
 * `custom_field_values.value_option_id`, nunca por `label`: mesmo motivo de
 * `opportunity-origins.ts` — renomear a opção não quebra o dado já gravado. Dono 09/11/2026:
 * seleção ÚNICA na v1 (sem tabela de junção N:N para múltiplos valores).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("custom_field_options")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("field_definition_id", "uuid", (c) =>
      c.notNull().references("custom_field_definitions.id").onDelete("cascade"),
    )
    .addColumn("label", "text", (c) => c.notNull())
    .addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("deleted_at", "timestamptz", (c) => c.defaultTo(null))
    .execute();

  await sql`
    create index custom_field_options_definition_idx on custom_field_options (field_definition_id)
    where deleted_at is null
  `.execute(db);

  await sql`alter table custom_field_options enable row level security`.execute(db);
  await sql`alter table custom_field_options force row level security`.execute(db);
  await sql`
    create policy custom_field_options_select on custom_field_options for select
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy custom_field_options_insert on custom_field_options for insert
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy custom_field_options_update on custom_field_options for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy custom_field_options_delete on custom_field_options for delete
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on custom_field_options to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists custom_field_options`.execute(db);
}
