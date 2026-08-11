import { Kysely, sql } from "kysely";

/**
 * Fase 19 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3), Parte A — motor de
 * relatórios manual. Decisão real já tomada na Fase 14 (Tema 6, seção 6): este sistema é
 * SEPARADO da Análise de IA (`ai_saved_analyses`, migration 0027) — o proprietário do produto
 * rejeitou explicitamente uma base única. `metric`/`dimension`/`chart_type` ficam como texto
 * livre validado na aplicação (`report-definitions.service.ts`), mesmo padrão já usado por
 * `sales_targets.currency`/outras colunas-enum-como-texto deste schema — evita migration nova
 * a cada metrica/dimensão nova. Reaproveita `audit_log_capture()` (migration 0013), nenhuma
 * função nova. Sem `UPDATE` exposto (só criar/listar/reexecutar/remover, mesmo escopo mínimo
 * já decidido para `sales_targets` na Fase 18).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("report_definitions")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("metric", "text", (c) => c.notNull())
    .addColumn("dimension", "text")
    .addColumn("chart_type", "text", (c) => c.notNull())
    .addColumn("period_start", "date")
    .addColumn("period_end", "date")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("report_definitions_org_idx")
    .on("report_definitions")
    .columns(["organization_id", "created_at"])
    .execute();

  await sql`alter table report_definitions enable row level security`.execute(db);
  await sql`alter table report_definitions force row level security`.execute(db);
  await sql`create policy report_definitions_select on report_definitions for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy report_definitions_insert on report_definitions for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy report_definitions_delete on report_definitions for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, delete on report_definitions to cmcrm_app`.execute(db);

  await sql`
    create trigger audit_report_definitions after insert or update or delete on report_definitions
    for each row execute function audit_log_capture()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("report_definitions").execute();
}
