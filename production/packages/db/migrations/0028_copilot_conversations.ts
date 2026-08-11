import { Kysely, sql } from "kysely";

/**
 * Fase 20 (copiloto flutuante) — histórico pessoal de conversa multi-turno com o agente
 * `copiloto`. Duas tabelas, mesmo esqueleto de RLS/trigger/grant de `0027_ai_saved_analyses`:
 * `copilot_conversations` (dona da conversa, `user_id` nullable `on delete set null` — mesmo
 * padrão de `created_by_user_id` em `ai_saved_analyses`, preserva a conversa se o usuário for
 * removido) e `copilot_messages` (mensagens da conversa). `copilot_messages.organization_id`
 * é denormalizado (não existe precedente real de tabela filha com RLS via join no schema
 * atual — toda tabela com RLS própria tem sua própria coluna `organization_id`, ex.
 * `proposal_items`/`opportunity_stage_history`) — permite `create policy ... using
 * (organization_id = current_org_id())` direto, sem subquery contra `copilot_conversations`
 * em toda leitura. `title` de `copilot_conversations` fica nullable (preenchido depois, a
 * partir da primeira mensagem real — nunca inventado na criação).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("copilot_conversations")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("title", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("copilot_conversations_org_user_idx")
    .on("copilot_conversations")
    .columns(["organization_id", "user_id", "updated_at"])
    .execute();

  await sql`
    create trigger copilot_conversations_set_updated_at
    before update on copilot_conversations
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table copilot_conversations enable row level security`.execute(db);
  await sql`alter table copilot_conversations force row level security`.execute(db);
  await sql`create policy copilot_conversations_select on copilot_conversations for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy copilot_conversations_insert on copilot_conversations for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy copilot_conversations_update on copilot_conversations for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy copilot_conversations_delete on copilot_conversations for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on copilot_conversations to cmcrm_app`.execute(db);

  await sql`
    create trigger audit_copilot_conversations after insert or update or delete on copilot_conversations
    for each row execute function audit_log_capture()
  `.execute(db);

  await db.schema
    .createTable("copilot_messages")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("conversation_id", "uuid", (c) =>
      c.notNull().references("copilot_conversations.id").onDelete("cascade"),
    )
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("role", "text", (c) => c.notNull())
    .addColumn("content", "text", (c) => c.notNull())
    .addColumn("tool_trace", "jsonb")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table copilot_messages add constraint copilot_messages_role_check check (role in ('user','assistant'))`.execute(
    db,
  );

  await db.schema
    .createIndex("copilot_messages_conversation_idx")
    .on("copilot_messages")
    .columns(["conversation_id", "created_at"])
    .execute();

  await sql`alter table copilot_messages enable row level security`.execute(db);
  await sql`alter table copilot_messages force row level security`.execute(db);
  await sql`create policy copilot_messages_select on copilot_messages for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy copilot_messages_insert on copilot_messages for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy copilot_messages_delete on copilot_messages for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, delete on copilot_messages to cmcrm_app`.execute(db);

  await sql`
    create trigger audit_copilot_messages after insert or update or delete on copilot_messages
    for each row execute function audit_log_capture()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("copilot_messages").execute();
  await db.schema.dropTable("copilot_conversations").execute();
}
