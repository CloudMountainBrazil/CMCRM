import { Kysely, sql } from "kysely";

/**
 * U-CRMB-22 onda 1 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026) — fundação de dados de campo
 * personalizado. EAV tipado (não JSONB solto, não `ALTER TABLE` dinâmico — desenho em
 * `/tmp/f3-cmcrm1a-a.txt` item 2): RLS por `organization_id` precisa ser testável com
 * `current_org_id()` igual ao resto do produto, e filtro/coluna de lista por campo pede
 * tipagem, não expressão por GIN dentro de um JSONB.
 *
 * `key` é o identificador estável (usado por import CSV e, no futuro, por relatório/API) —
 * nunca o `label`, que o cliente pode renomear sem quebrar dado já gravado. Soft delete
 * (`deleted_at`) em vez de `DELETE` físico: um campo descontinuado não pode apagar o valor
 * histórico já gravado em `custom_field_values` (mesma razão de
 * `0105_opportunity_logical_delete.ts`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("custom_field_definitions")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("entity_type", "text", (c) => c.notNull())
    .addColumn("key", "text", (c) => c.notNull())
    .addColumn("label", "text", (c) => c.notNull())
    .addColumn("field_type", "text", (c) => c.notNull())
    .addColumn("required", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("show_in_form", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("show_in_detail", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("show_in_list", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("show_in_filter", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("deleted_at", "timestamptz", (c) => c.defaultTo(null))
    .execute();

  await sql`
    alter table custom_field_definitions add constraint custom_field_definitions_entity_type_ck
    check (entity_type in ('company', 'person', 'lead', 'opportunity'))
  `.execute(db);
  await sql`
    alter table custom_field_definitions add constraint custom_field_definitions_field_type_ck
    check (field_type in ('text', 'number', 'date', 'boolean', 'select'))
  `.execute(db);
  // `key` nunca muda de sentido entre dois campos vivos da mesma entidade — só entre campos
  // vivos: um `key` reaproveitado depois de soft-delete do campo anterior é permitido (o
  // valor histórico do campo antigo continua apontando pelo `field_definition_id`, não pelo
  // `key`).
  await sql`
    create unique index custom_field_definitions_org_entity_key_uidx
    on custom_field_definitions (organization_id, entity_type, key)
    where deleted_at is null
  `.execute(db);

  await sql`
    create trigger custom_field_definitions_set_updated_at
    before update on custom_field_definitions
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table custom_field_definitions enable row level security`.execute(db);
  await sql`alter table custom_field_definitions force row level security`.execute(db);
  await sql`
    create policy custom_field_definitions_select on custom_field_definitions for select
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy custom_field_definitions_insert on custom_field_definitions for insert
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy custom_field_definitions_update on custom_field_definitions for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy custom_field_definitions_delete on custom_field_definitions for delete
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    grant select, insert, update, delete on custom_field_definitions to cmcrm_app
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists custom_field_definitions`.execute(db);
}
