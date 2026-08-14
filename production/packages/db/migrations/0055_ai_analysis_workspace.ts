import { Kysely, sql } from "kysely";

/**
 * Fase 6 do plano de produção (doc 14 §2 — escopo 3; decisão D24: "redesenho completo +
 * galeria + sugestões + refino + agendar").
 *
 * A Análise de IA hoje é um `Textarea` e um botão: cada pedido é uma execução solta em
 * `ai_runs`, sem antes nem depois. Isso torna impossíveis dois itens literais do escopo —
 * **refinamento conversacional** ("e agora só do último trimestre") e **agendar**.
 *
 * --- (1)/(2) `ai_analysis_threads` + `ai_analysis_turns` — o refino conversacional ---------
 * ⚠ **Mesmo mecanismo do copiloto, não um segundo mecanismo.** O runtime de agentes já aceita
 * histórico multi-turno (`RunAiAgentInput.history`, semeado antes do turno novo em
 * `runAgentToolLoop`) e isso é genérico, não específico do copiloto. O que faltava para a
 * Análise de IA era só onde guardar os turnos — daí este par de tabelas, cópia deliberada da
 * forma de `copilot_conversations`/`copilot_messages` (migration 0028), incluindo o
 * `organization_id` denormalizado em `*_turns` (a policy precisa do recorte sem join).
 *
 * ⚠ **Diferença real para o copiloto**: o turno do assistente NÃO é gravado pela Activity do
 * Temporal (como em `copilot_messages`), e sim consolidado pelo backend quando a execução é
 * lida já concluída — `ai_run_id` tem índice ÚNICO exatamente para isso: a consolidação é
 * idempotente, dois polls simultâneos do mesmo run não podem virar dois turnos. A escolha
 * evita um segundo ponto de escrita dentro da Activity (que hoje conhece só o copiloto) e
 * mantém a regra de negócio no serviço.
 *
 * --- (3) `ai_analysis_schedules` — agendar com guarda de orçamento -------------------------
 * O §2 pede "reaproveitar e agendar (com guarda de orçamento)". `next_run_at` é o relógio: a
 * varredura do Temporal pega o que venceu, dispara e reagenda. `last_run_status` guarda o que
 * ACONTECEU de verdade, incluindo `pulado_orcamento` — porque a guarda de orçamento não pode
 * ser silenciosa: um agendamento que parou de rodar porque o teto mensal da organização
 * estourou tem de dizer isso na tela, não sumir.
 *
 * ⚠ `cadence` é enum de código com CHECK no banco (`diaria`/`semanal`/`mensal`): diferente de
 * um rótulo, é a regra que decide o próximo disparo pago. Mesma distinção que a 0052 usou
 * para `deal_type` — lista de escolha editável pertence a rótulo, não a roteamento.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("ai_analysis_threads")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("title", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`create index ai_analysis_threads_org_user_idx on ai_analysis_threads (organization_id, created_by_user_id, created_at desc)`.execute(
    db,
  );
  await sql`alter table ai_analysis_threads enable row level security`.execute(db);
  await sql`alter table ai_analysis_threads force row level security`.execute(db);
  await sql`create policy ai_analysis_threads_select on ai_analysis_threads for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_analysis_threads_insert on ai_analysis_threads for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_analysis_threads_update on ai_analysis_threads for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_analysis_threads_delete on ai_analysis_threads for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_analysis_threads to cmcrm_app`.execute(db);
  await sql`create trigger ai_analysis_threads_set_updated_at before update on ai_analysis_threads for each row execute function set_updated_at()`.execute(
    db,
  );

  await db.schema
    .createTable("ai_analysis_turns")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("thread_id", "uuid", (c) =>
      c.notNull().references("ai_analysis_threads.id").onDelete("cascade"),
    )
    .addColumn("role", "text", (c) => c.notNull())
    .addColumn("content", "text", (c) => c.notNull())
    .addColumn("ai_run_id", "uuid", (c) => c.references("ai_runs.id").onDelete("set null"))
    .addColumn("output", "jsonb")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`alter table ai_analysis_turns add constraint ai_analysis_turns_role_check check (role in (${sql.lit("user")}, ${sql.lit("assistant")}))`.execute(
    db,
  );
  await sql`create index ai_analysis_turns_thread_idx on ai_analysis_turns (thread_id, created_at)`.execute(
    db,
  );
  await sql`create unique index ai_analysis_turns_run_uidx on ai_analysis_turns (ai_run_id) where ai_run_id is not null`.execute(
    db,
  );
  await sql`alter table ai_analysis_turns enable row level security`.execute(db);
  await sql`alter table ai_analysis_turns force row level security`.execute(db);
  await sql`create policy ai_analysis_turns_select on ai_analysis_turns for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_analysis_turns_insert on ai_analysis_turns for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_analysis_turns_delete on ai_analysis_turns for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, delete on ai_analysis_turns to cmcrm_app`.execute(db);

  await db.schema
    .createTable("ai_analysis_schedules")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("prompt", "text", (c) => c.notNull())
    .addColumn("cadence", "text", (c) => c.notNull())
    .addColumn("enabled", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("next_run_at", "timestamptz", (c) => c.notNull())
    .addColumn("last_run_at", "timestamptz")
    .addColumn("last_run_status", "text")
    .addColumn("last_ai_run_id", "uuid", (c) => c.references("ai_runs.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`alter table ai_analysis_schedules add constraint ai_analysis_schedules_cadence_check check (cadence in (${sql.lit("diaria")}, ${sql.lit("semanal")}, ${sql.lit("mensal")}))`.execute(
    db,
  );
  await sql`create index ai_analysis_schedules_due_idx on ai_analysis_schedules (next_run_at) where enabled`.execute(
    db,
  );
  await sql`create index ai_analysis_schedules_org_idx on ai_analysis_schedules (organization_id, created_at desc)`.execute(
    db,
  );
  await sql`alter table ai_analysis_schedules enable row level security`.execute(db);
  await sql`alter table ai_analysis_schedules force row level security`.execute(db);
  await sql`create policy ai_analysis_schedules_select on ai_analysis_schedules for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_analysis_schedules_insert on ai_analysis_schedules for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_analysis_schedules_update on ai_analysis_schedules for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_analysis_schedules_delete on ai_analysis_schedules for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_analysis_schedules to cmcrm_app`.execute(db);
  await sql`create trigger ai_analysis_schedules_set_updated_at before update on ai_analysis_schedules for each row execute function set_updated_at()`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("ai_analysis_schedules").execute();
  await db.schema.dropTable("ai_analysis_turns").execute();
  await db.schema.dropTable("ai_analysis_threads").execute();
}
