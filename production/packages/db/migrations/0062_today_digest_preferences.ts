import { sql, type Kysely } from "kysely";

/**
 * Fase 7 do doc 14 — digest proativo do Meu Dia (decisão de custo já tomada: NUNCA gera uma
 * segunda análise, só entrega mais cedo o que `daily_briefings` (migration 0054, índice único
 * por `organization_id, user_id, briefing_date`) já garantiria de qualquer forma).
 *
 * ⚠ **Tabela dedicada, não uma entrada nova em `user_ui_preferences`.** `user_ui_preferences`
 * (migration 0054) é um blob JSONB por `scope` — serviria para guardar `{digestEnabled,
 * digestChannel}` como preferência de tela, mas o worker do Temporal precisa varrer TODOS os
 * usuários com `digest_enabled = true` de cada organização a cada ciclo (mesmo padrão de
 * `ai_analysis_schedules.enabled`/`next_run_at` já usado pela varredura de Análise de IA,
 * `analysis-schedule-sweep.ts`) — fazer isso contra um JSONB sem coluna própria exigiria
 * `value->>'digestEnabled' = 'true'` sem índice, escaneando toda a tabela de preferências de
 * TODAS as telas a cada ciclo. Coluna booleana real + índice parcial resolve isso igual à
 * varredura de análise agendada.
 *
 * `last_digest_sent_at`: idempotência real do "nunca reenviado 2x no mesmo dia" (doc 14 Fase 7)
 * — o sweep compara a DATA (não só existência) antes de gerar/enviar; um usuário que já recebeu
 * hoje é pulado mesmo que o schedule rode de novo (retry do Temporal, restart do worker etc.).
 *
 * RLS/GRANT no mesmo padrão de `user_ui_preferences`/`account_objections` (migrations 0054/
 * 0057) — preferência é dado do PRÓPRIO usuário, filtro de aplicação por `user_id` fica no
 * serviço (`TodayPreferencesService`), RLS só garante o recorte por organização.
 *
 * Trigger de auditoria GENÉRICO (`audit_log_capture()`, migration 0013) — nenhum campo
 * sensível aqui (booleano + enum de canal + timestamp, mesma classe de `user_ui_preferences`,
 * que também usa o trigger genérico).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("today_digest_preferences")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("user_id", "uuid", (c) => c.notNull().references("users.id").onDelete("cascade"))
    .addColumn("digest_enabled", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("digest_channel", "text")
    .addColumn("last_digest_sent_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table today_digest_preferences add constraint today_digest_preferences_channel_check check (digest_channel is null or digest_channel in ('email','whatsapp'))`.execute(
    db,
  );
  await sql`alter table today_digest_preferences add constraint today_digest_preferences_org_user_uq unique (organization_id, user_id)`.execute(
    db,
  );

  // Índice parcial — só as linhas que o sweep realmente varre a cada ciclo (mesmo raciocínio
  // de custo de `ai_analysis_schedules_due_idx`, se existir um equivalente).
  await db.schema
    .createIndex("today_digest_preferences_enabled_idx")
    .on("today_digest_preferences")
    .columns(["organization_id", "digest_enabled"])
    .where("digest_enabled", "=", true)
    .execute();

  await sql`alter table today_digest_preferences enable row level security`.execute(db);
  await sql`alter table today_digest_preferences force row level security`.execute(db);
  await sql`create policy today_digest_preferences_select on today_digest_preferences for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy today_digest_preferences_insert on today_digest_preferences for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy today_digest_preferences_update on today_digest_preferences for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy today_digest_preferences_delete on today_digest_preferences for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on today_digest_preferences to cmcrm_app`.execute(
    db,
  );
  await sql`create trigger today_digest_preferences_set_updated_at before update on today_digest_preferences for each row execute function set_updated_at()`.execute(
    db,
  );
  await sql`create trigger today_digest_preferences_audit after insert or update or delete on today_digest_preferences for each row execute function audit_log_capture()`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("today_digest_preferences").execute();
}
