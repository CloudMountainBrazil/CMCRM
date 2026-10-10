import { Kysely, sql } from "kysely";

/**
 * Fase 3 (doc 10 §3): funil de vendas real — `pipelines`/`stages`/`opportunities`/`leads`,
 * cada um dono da própria tabela (doc 10 §2 item 3). Mesmo esqueleto de RLS/FTS/trigger de
 * `updated_at` da migration 0004 (`f_unaccent`/`set_updated_at` já existem, reaproveitados,
 * não recriados).
 *
 * `stages.requires_next_action`/`requires_expected_close_date` são a versão real-de-backend
 * do `STAGE_ENTRY_REQUIREMENTS` hoje hardcoded em `a tela navegável de validação do Gate E (.../opportunities/format.ts)`
 * (item 43 do doc08) — dado no banco, não fixture de frontend, para o service poder validar
 * de verdade (doc 10 §3, "agora contra regra real de backend, não só front"). Seedado abaixo
 * só para `negociacao` (único caso real hoje), mas qualquer etapa futura pode exigir os
 * mesmos campos só com um UPDATE, sem deploy de código.
 *
 * `opportunity_stage_history` é o registro real de movimentação de etapa (critério de
 * validação "tudo persistido") e também a base de dado que a activity do Temporal (Fase 3,
 * ADR 0003) usa para decidir SLA/reatribuição junto de `opportunities.last_contact_at`.
 *
 * `sla_events` é a prova persistida de que a regra determinística disparou de verdade pelo
 * Temporal (nunca pelo frontend, doc 07 §2.19 premissa operacional backend-first) — gravado
 * pela activity, nunca pelo `OpportunitiesController`.
 *
 * `organizations_select_scheduler`: segunda política RLS permissiva em `organizations`
 * (RLS já forçado desde a migration 0002) para a activity de varredura de SLA poder
 * enumerar tenants sem um role novo com BYPASSRLS — ver `packages/db/src/tenant-context.ts`
 * `withScheduler()`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- pipelines -------------------------------------------------------------------------
  await db.schema
    .createTable("pipelines")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("is_default", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("pipelines_org_idx")
    .on("pipelines")
    .columns(["organization_id"])
    .execute();
  await sql`alter table pipelines enable row level security`.execute(db);
  await sql`alter table pipelines force row level security`.execute(db);
  await sql`create policy pipelines_select on pipelines for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy pipelines_insert on pipelines for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy pipelines_update on pipelines for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy pipelines_delete on pipelines for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on pipelines to cmcrm_app`.execute(db);
  // `cmcrm_bootstrap` (migration 0003) precisa seedar o pipeline default dentro da mesma
  // transação de `OrganizationsService.bootstrap()` — privilégio mínimo, só INSERT.
  await sql`grant insert on pipelines to cmcrm_bootstrap`.execute(db);

  // --- stages ------------------------------------------------------------------------------
  await db.schema
    .createTable("stages")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("pipeline_id", "uuid", (c) =>
      c.notNull().references("pipelines.id").onDelete("cascade"),
    )
    .addColumn("key", "text", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("stage_order", "integer", (c) => c.notNull())
    .addColumn("type", "text", (c) => c.notNull().defaultTo("aberta"))
    .addColumn("tone", "text")
    .addColumn("description", "text")
    .addColumn("entry_criteria", "text")
    .addColumn("exit_trigger", "text")
    .addColumn("suggested_probability", "integer")
    .addColumn("requires_next_action", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("requires_expected_close_date", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("stages_pipeline_key_unique", ["pipeline_id", "key"])
    .execute();
  await db.schema.createIndex("stages_org_idx").on("stages").columns(["organization_id"]).execute();
  await db.schema
    .createIndex("stages_pipeline_order_idx")
    .on("stages")
    .columns(["pipeline_id", "stage_order"])
    .execute();
  await sql`alter table stages enable row level security`.execute(db);
  await sql`alter table stages force row level security`.execute(db);
  await sql`create policy stages_select on stages for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy stages_insert on stages for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy stages_update on stages for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy stages_delete on stages for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on stages to cmcrm_app`.execute(db);
  await sql`grant insert on stages to cmcrm_bootstrap`.execute(db);

  // --- opportunities -------------------------------------------------------------------
  await db.schema
    .createTable("opportunities")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("company_id", "uuid", (c) =>
      c.notNull().references("companies.id").onDelete("cascade"),
    )
    .addColumn("pipeline_id", "uuid", (c) => c.notNull().references("pipelines.id"))
    .addColumn("stage_id", "uuid", (c) => c.notNull().references("stages.id"))
    .addColumn("owner_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("presales_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("origin", "text")
    .addColumn("status", "text", (c) => c.notNull().defaultTo("aberta"))
    .addColumn("value", sql`numeric(14,2)`, (c) => c.notNull().defaultTo(0))
    .addColumn("currency", "text", (c) => c.notNull().defaultTo("BRL"))
    .addColumn("expected_close_date", "date")
    .addColumn("probability", "integer")
    .addColumn("next_action", "text")
    .addColumn("next_action_date", "date")
    .addColumn("outcome_reason", "text")
    .addColumn("latest_proposal_summary", "text")
    .addColumn("risks", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("last_contact_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("search_vector", sql`tsvector`)
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("opportunities_org_created_idx")
    .on("opportunities")
    .columns(["organization_id", "created_at"])
    .execute();
  await db.schema
    .createIndex("opportunities_org_stage_idx")
    .on("opportunities")
    .columns(["organization_id", "stage_id"])
    .execute();
  await db.schema
    .createIndex("opportunities_org_status_contact_idx")
    .on("opportunities")
    .columns(["organization_id", "status", "last_contact_at"])
    .execute();
  await sql`create index opportunities_search_vector_idx on opportunities using gin (search_vector)`.execute(
    db,
  );
  await sql`create index opportunities_name_trgm_idx on opportunities using gin (f_unaccent(name) gin_trgm_ops)`.execute(
    db,
  );

  await sql`
    create or replace function opportunities_search_vector_update() returns trigger as $$
    begin
      new.search_vector :=
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.name, ''))), 'A') ||
        setweight(to_tsvector('portuguese', f_unaccent(coalesce(new.next_action, ''))), 'C');
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger opportunities_search_vector_trigger
    before insert or update of name, next_action on opportunities
    for each row execute function opportunities_search_vector_update()
  `.execute(db);
  await sql`
    create trigger opportunities_set_updated_at
    before update on opportunities
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table opportunities enable row level security`.execute(db);
  await sql`alter table opportunities force row level security`.execute(db);
  await sql`create policy opportunities_select on opportunities for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunities_insert on opportunities for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunities_update on opportunities for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunities_delete on opportunities for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on opportunities to cmcrm_app`.execute(db);

  // --- opportunity_stage_history (append-only) ------------------------------------------
  await db.schema
    .createTable("opportunity_stage_history")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    .addColumn("from_stage_id", "uuid", (c) => c.references("stages.id"))
    .addColumn("to_stage_id", "uuid", (c) => c.notNull().references("stages.id"))
    .addColumn("changed_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("changed_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("opportunity_stage_history_opp_idx")
    .on("opportunity_stage_history")
    .columns(["opportunity_id", "changed_at"])
    .execute();
  await sql`alter table opportunity_stage_history enable row level security`.execute(db);
  await sql`alter table opportunity_stage_history force row level security`.execute(db);
  await sql`create policy opportunity_stage_history_select on opportunity_stage_history for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_stage_history_insert on opportunity_stage_history for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert on opportunity_stage_history to cmcrm_app`.execute(db);

  // --- leads -------------------------------------------------------------------------------
  await db.schema
    .createTable("leads")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("contact_name", "text")
    .addColumn("origin", "text", (c) => c.notNull().defaultTo("manual"))
    .addColumn("status", "text", (c) => c.notNull().defaultTo("novo"))
    .addColumn("channel_handle", "text", (c) => c.notNull().defaultTo(""))
    .addColumn("message", "text")
    .addColumn("owner_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("converted_company_id", "uuid", (c) =>
      c.references("companies.id").onDelete("set null"),
    )
    .addColumn("converted_opportunity_id", "uuid", (c) =>
      c.references("opportunities.id").onDelete("set null"),
    )
    .addColumn("ambiguous_matches", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("leads_org_created_idx")
    .on("leads")
    .columns(["organization_id", "created_at"])
    .execute();
  await db.schema
    .createIndex("leads_org_status_idx")
    .on("leads")
    .columns(["organization_id", "status"])
    .execute();
  await sql`
    create trigger leads_set_updated_at
    before update on leads
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`alter table leads enable row level security`.execute(db);
  await sql`alter table leads force row level security`.execute(db);
  await sql`create policy leads_select on leads for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy leads_insert on leads for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy leads_update on leads for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy leads_delete on leads for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on leads to cmcrm_app`.execute(db);

  // --- sla_events (append-only, gravado só pela activity do Temporal) -------------------
  await db.schema
    .createTable("sla_events")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    .addColumn("kind", "text", (c) => c.notNull())
    .addColumn("days_since_last_contact", "integer", (c) => c.notNull())
    .addColumn("previous_owner_user_id", "uuid", (c) =>
      c.references("users.id").onDelete("set null"),
    )
    .addColumn("new_owner_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("detail", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("sla_events_opp_idx")
    .on("sla_events")
    .columns(["opportunity_id", "created_at"])
    .execute();
  await sql`alter table sla_events enable row level security`.execute(db);
  await sql`alter table sla_events force row level security`.execute(db);
  await sql`create policy sla_events_select on sla_events for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy sla_events_insert on sla_events for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert on sla_events to cmcrm_app`.execute(db);

  // --- varredura de SLA cross-tenant (Temporal, ADR 0003) -------------------------------
  await sql`
    create policy organizations_select_scheduler on organizations for select
    using (current_setting('app.is_scheduler', true) = 'true')
  `.execute(db);

  // --- seed do pipeline fixo "Vendas Diretas" (7 etapas, o pacote de dados mockados do Gate E/src/
  // fixtures/pipeline.ts) para toda organização já existente (criada nas Fases 0-2) —
  // organizações criadas depois desta migration são seedadas por
  // `PipelinesService.seedDefaultPipeline()`, chamado dentro de `OrganizationsService.
  // bootstrap()`. `set_config` explícito por organização por robustez (independe do
  // migrator ter ou não BYPASSRLS).
  const organizations = await sql<{ id: string }>`select id from organizations`.execute(db);
  for (const org of organizations.rows) {
    await sql`select set_config('app.current_org_id', ${org.id}, true)`.execute(db);
    const pipeline = await sql<{
      id: string;
    }>`insert into pipelines (organization_id, name, is_default) values (${org.id}, 'Vendas Diretas', true) returning id`.execute(
      db,
    );
    const pipelineId = pipeline.rows[0]!.id;
    const stages: Array<[string, string, number, string, string | null, number, boolean, boolean]> =
      [
        ["novo-lead", "Novo Lead", 1, "aberta", null, 10, false, false],
        ["qualificacao", "Qualificação", 2, "aberta", null, 25, false, false],
        ["diagnostico", "Diagnóstico", 3, "aberta", null, 45, false, false],
        ["proposta-enviada", "Proposta Enviada", 4, "aberta", null, 60, false, false],
        ["negociacao", "Negociação", 5, "aberta", null, 80, true, true],
        ["ganhas", "Ganha", 6, "ganha", "success", 100, false, false],
        ["perdidas", "Perdida", 7, "perdida", "danger", 0, false, false],
      ];
    for (const [
      key,
      name,
      order,
      type,
      tone,
      probability,
      requiresNextAction,
      requiresCloseDate,
    ] of stages) {
      await sql`
        insert into stages (organization_id, pipeline_id, key, name, stage_order, type, tone, suggested_probability, requires_next_action, requires_expected_close_date)
        values (${org.id}, ${pipelineId}, ${key}, ${name}, ${order}, ${type}, ${tone}, ${probability}, ${requiresNextAction}, ${requiresCloseDate})
      `.execute(db);
    }
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists organizations_select_scheduler on organizations`.execute(db);
  await db.schema.dropTable("sla_events").execute();
  await db.schema.dropTable("leads").execute();
  await db.schema.dropTable("opportunity_stage_history").execute();
  await db.schema.dropTable("opportunities").execute();
  await sql`drop function if exists opportunities_search_vector_update()`.execute(db);
  await db.schema.dropTable("stages").execute();
  await db.schema.dropTable("pipelines").execute();
}
