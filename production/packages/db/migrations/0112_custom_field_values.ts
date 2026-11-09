import { Kysely, sql } from "kysely";

/**
 * U-CRMB-22 onda 1 — valor de campo personalizado por registro. Uma coluna de valor por
 * `field_type` (`value_text`/`value_number`/`value_date`/`value_boolean`/`value_option_id`),
 * só uma não-nula por linha, conforme o `field_type` da definição — checado na aplicação
 * (`CustomFieldValuesService`), não em `CHECK` de banco: mesma folga que o produto já dá à
 * validação de app vs. banco em outras tabelas (doc 10 §2).
 *
 * Sem FK condicional de `entity_id` para `companies.id`/`people.id`/`leads.id`/
 * `opportunities.id` — o Postgres não modela FK por `entity_type`. Mesma lacuna documentada
 * em `companies.service.ts` (`assertEconomicGroupInTenant`): a checagem de organização E de
 * existência do registro-alvo fica na aplicação, antes de gravar.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("custom_field_values")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("field_definition_id", "uuid", (c) =>
      c.notNull().references("custom_field_definitions.id").onDelete("cascade"),
    )
    .addColumn("entity_type", "text", (c) => c.notNull())
    .addColumn("entity_id", "uuid", (c) => c.notNull())
    .addColumn("value_text", "text")
    .addColumn("value_number", "numeric")
    .addColumn("value_date", "date")
    .addColumn("value_boolean", "boolean")
    .addColumn("value_option_id", "uuid", (c) =>
      c.references("custom_field_options.id").onDelete("restrict"),
    )
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    alter table custom_field_values add constraint custom_field_values_entity_type_ck
    check (entity_type in ('company', 'person', 'lead', 'opportunity'))
  `.execute(db);

  // Um valor por campo por registro — gravar de novo é upsert, nunca linha nova.
  await sql`
    create unique index custom_field_values_org_field_entity_uidx
    on custom_field_values (organization_id, field_definition_id, entity_id)
  `.execute(db);
  // "todos os campos de um registro" — leitura de detalhe/formulário.
  await sql`
    create index custom_field_values_entity_idx
    on custom_field_values (organization_id, entity_type, entity_id)
  `.execute(db);
  // Filtro de lista por campo (onda 2 decide se expõe na API das 4 entidades).
  await sql`
    create index custom_field_values_text_idx
    on custom_field_values (organization_id, field_definition_id, value_text)
    where value_text is not null
  `.execute(db);
  await sql`
    create index custom_field_values_number_idx
    on custom_field_values (organization_id, field_definition_id, value_number)
    where value_number is not null
  `.execute(db);
  await sql`
    create index custom_field_values_date_idx
    on custom_field_values (organization_id, field_definition_id, value_date)
    where value_date is not null
  `.execute(db);
  await sql`
    create index custom_field_values_option_idx
    on custom_field_values (organization_id, field_definition_id, value_option_id)
    where value_option_id is not null
  `.execute(db);

  await sql`
    create trigger custom_field_values_set_updated_at
    before update on custom_field_values
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table custom_field_values enable row level security`.execute(db);
  await sql`alter table custom_field_values force row level security`.execute(db);
  await sql`
    create policy custom_field_values_select on custom_field_values for select
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy custom_field_values_insert on custom_field_values for insert
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy custom_field_values_update on custom_field_values for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy custom_field_values_delete on custom_field_values for delete
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on custom_field_values to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists custom_field_values`.execute(db);
}
