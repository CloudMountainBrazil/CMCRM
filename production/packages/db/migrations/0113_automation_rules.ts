import { Kysely, sql } from "kysely";

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Regra de automação: gatilho
 * (`trigger_type`) + condição opcional (`condition`, árvore `all`/`any`/cláusula — avaliada
 * em `automation-condition.ts`, campo nativo ou `custom:<field_definition_id>`) + 1 ação
 * (`action_type`). `action_type` HOJE só cobre as 3 ações internas desta onda — `check`
 * fechado de propósito (mesmo padrão incremental de `0103_opportunity_origin_closed_list`,
 * que já alterou um `check` existente para abrir a lista depois): `enviar_email`/
 * `chamar_webhook` (onda 3) entram por outra migration que ALTERA este `check`, nunca pela
 * aplicação confiando sozinha num valor que o banco ainda rejeitaria.
 *
 * `trigger_type = 'mudanca_etapa'` só faz sentido para `entity_type = 'opportunity'` — é a
 * única das 4 entidades com `stage_id`/pipeline (migration 0005). Não é um `CHECK` (cruzaria
 * duas colunas com lista fechada cada, mais simples na aplicação) — validado em
 * `AutomationRulesService.create`/`update`, mesma folga já documentada para `field_type` x
 * `custom_field_values` na migration 0112.
 *
 * RLS no padrão direto da migration 0004 (organization_id = current_org_id()), não por
 * subquery — mesma política de toda tabela de negócio deste produto.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("automation_rules")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("entity_type", "text", (c) => c.notNull())
    .addColumn("trigger_type", "text", (c) => c.notNull())
    .addColumn("trigger_field", "text")
    .addColumn("condition", "jsonb")
    .addColumn("action_type", "text", (c) => c.notNull())
    .addColumn("action_payload", "jsonb", (c) => c.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn("enabled", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("deleted_at", "timestamptz")
    .execute();

  await sql`
    alter table automation_rules add constraint automation_rules_entity_type_ck
    check (entity_type in ('company', 'person', 'lead', 'opportunity'))
  `.execute(db);
  await sql`
    alter table automation_rules add constraint automation_rules_trigger_type_ck
    check (trigger_type in ('registro_criado', 'mudanca_etapa', 'mudanca_campo'))
  `.execute(db);
  await sql`
    alter table automation_rules add constraint automation_rules_trigger_field_ck
    check (trigger_type <> 'mudanca_campo' or trigger_field is not null)
  `.execute(db);
  await sql`
    alter table automation_rules add constraint automation_rules_action_type_ck
    check (action_type in ('criar_tarefa', 'notificar', 'preencher_campo'))
  `.execute(db);

  await sql`
    create index automation_rules_org_entity_trigger_idx
    on automation_rules (organization_id, entity_type, trigger_type)
    where deleted_at is null
  `.execute(db);

  await sql`
    create trigger automation_rules_set_updated_at
    before update on automation_rules
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table automation_rules enable row level security`.execute(db);
  await sql`alter table automation_rules force row level security`.execute(db);
  await sql`
    create policy automation_rules_select on automation_rules for select
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy automation_rules_insert on automation_rules for insert
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy automation_rules_update on automation_rules for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy automation_rules_delete on automation_rules for delete
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on automation_rules to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists automation_rules`.execute(db);
}
