import { Kysely, sql } from "kysely";

/**
 * Fase 19 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3), Parte B — "Inteligência -
 * Análise de IA". Tabela SEPARADA de `report_definitions` (migration 0026, decisão real da
 * Fase 14 Tema 6) e também separada de `ai_runs` (migration 0012): `ai_runs` é o trace técnico
 * de governança (visibilidade restrita a `AiGovernanceGuard`, org_admin/gestor-comercial —
 * `ai-runs.controller.ts`) — uma análise salva aqui precisa ser visível/reaberta por QUALQUER
 * usuário que a criou (ou a organização toda, decisão simples registrada no relatório desta
 * fase: mesma visibilidade org-wide já usada por `report_definitions`), sem exigir papel de
 * governança. `ai_run_id` referencia o `ai_runs` real que gerou esta análise (rastreabilidade
 * de custo/trace), nullable porque o registro é criado só depois que a execução termina
 * (nunca durante — nunca salva um resultado parcial). `blocks` guarda a saída estruturada rica
 * (JSON: título/tipo por bloco — gráfico de barra/linha/pizza/funil ou tabela) já pronta para
 * renderizar sem reprocessar a resposta do modelo.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("ai_saved_analyses")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("ai_run_id", "uuid", (c) => c.references("ai_runs.id").onDelete("set null"))
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("prompt", "text", (c) => c.notNull())
    .addColumn("summary", "text", (c) => c.notNull())
    .addColumn("blocks", "jsonb", (c) => c.notNull())
    .addColumn("evidence", "text")
    .addColumn("confidence", sql`numeric(3,2)`)
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("ai_saved_analyses_org_idx")
    .on("ai_saved_analyses")
    .columns(["organization_id", "created_at"])
    .execute();

  await sql`alter table ai_saved_analyses enable row level security`.execute(db);
  await sql`alter table ai_saved_analyses force row level security`.execute(db);
  await sql`create policy ai_saved_analyses_select on ai_saved_analyses for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_saved_analyses_insert on ai_saved_analyses for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_saved_analyses_delete on ai_saved_analyses for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, delete on ai_saved_analyses to cmcrm_app`.execute(db);

  await sql`
    create trigger audit_ai_saved_analyses after insert or update or delete on ai_saved_analyses
    for each row execute function audit_log_capture()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("ai_saved_analyses").execute();
}
