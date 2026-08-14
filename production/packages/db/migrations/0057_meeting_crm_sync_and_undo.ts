import { sql, type Kysely } from "kysely";

/**
 * Fase 7 do doc 14 (ÚLTIMA fase do plano de produção) — fundação transversal de "reunião/e-mail/
 * nota de voz viram CRM real, com confirmação humana e desfazer".
 *
 * --- (1) `account_objections` — objeção de conta como entidade real -----------------------
 * Hoje a única objeção que existe no produto mora DENTRO do JSON de
 * `account_intelligence_snapshots.sections` (campo `conversation.objections`, string[] livre,
 * gerado por `submit_account_analysis`) — não é editável, não tem status, não é desfazível, e
 * some no próximo recálculo do snapshot. O pedido do dono (doc 14 §... Fase 7) é objeção real
 * na conta: uma linha por objeção, com origem (reunião real/e-mail real/Read.ai futuro/manual),
 * status de ciclo de vida (`aberta` → `resolvida`/`descartada`) e proveniência (`ai_run_id`
 * quando a IA extraiu, `created_by_user_id` quando foi digitada à mão).
 *
 * RLS/GRANT no MESMO padrão de `account_intelligence_snapshots` (migration 0054). Trigger de
 * auditoria GENÉRICO (`audit_log_capture()`, migration 0013) — nenhuma coluna sensível
 * recorrente aqui (é texto de negociação, já visível a quem tem acesso à conta; não é dado
 * pessoal de terceiro no sentido de LGPD, é percepção comercial sobre a NEGOCIAÇÃO), mesma
 * disciplina já usada para `account_intelligence_snapshots`/`account_health_snapshots`.
 *
 * --- (2) `ai_action_undo_log` — mecanismo genérico de "desfazer ação de IA" ----------------
 * Não existe nada parecido hoje: uma vez que o executor do listener de aprovação grava o
 * efeito real (tarefa, contato, objeção, mudança de etapa), não há trilha estruturada de COMO
 * desfazer aquele efeito especificamente — só o `audit_log` genérico (que registra o `to_jsonb`
 * da linha, não "o que fazer para reverter"). Esta tabela é a fundação: uma linha por
 * sub-ação real executada, com `undo_payload` (o mínimo de dado para reverter — ids, nunca o
 * estado anterior completo, por decisão desta fase) e `undone_at`/`undone_by_user_id` para
 * quando o "desfazer em um clique" (outra frente desta mesma fase) marcar como revertida.
 *
 * ⚠ Log de execução da própria IA, mesma classe de `audit_log`/`ai_runs` — não é dado pessoal
 * de terceiro, é rastro operacional da automação. Trigger de auditoria genérico serve (nenhum
 * campo sensível recorrente em `undo_payload`, que carrega só ids: `{taskId}`, `{personId}`,
 * `{objectionId}`, `{opportunityId, fromStageId, toStageId}`).
 *
 * --- (3) `meetings.record_kind` — nota de voz reusa a tabela/pipeline de reuniões ----------
 * ⚠ **Divergência do pedido literal, registrada aqui**: o pedido original nomeava esta coluna
 * `kind`. `meetings.kind` **já existe** desde a migration 0008 com semântica DIFERENTE e em uso
 * real (`'interna' | 'externa'`, `MEETING_KINDS` em `create-meeting.dto.ts`, exibido no
 * `CreateMeetingDialog.tsx`) — reaproveitar o nome quebraria esse contrato. Coluna nova,
 * `record_kind` (`'reuniao' | 'nota_voz'`), ortogonal a `kind`: uma nota de voz continua
 * podendo ser marcada `kind='interna'` (é o próprio vendedor gravando sozinho, nunca uma
 * reunião com o cliente presente) sem afetar `record_kind`.
 *
 * `attendee_names` já tem default `'{}'::text[]` (migration 0008) e `title` é `not null` SEM
 * default — confirmado antes desta migration: uma nota de voz criada programaticamente precisa
 * de um título gerado no serviço (`'Nota de voz — ' + data`), nunca um valor nulo — nenhuma
 * mudança de schema necessária para isso além da própria `record_kind`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // === (1) objeção de conta como entidade real ================================================
  await db.schema
    .createTable("account_objections")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("company_id", "uuid", (c) =>
      c.notNull().references("companies.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.references("opportunities.id").onDelete("set null"),
    )
    .addColumn("source_type", "text", (c) => c.notNull())
    .addColumn("source_meeting_id", "uuid", (c) => c.references("meetings.id").onDelete("set null"))
    .addColumn("source_communication_id", "uuid", (c) =>
      c.references("communications.id").onDelete("set null"),
    )
    .addColumn("text", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull().defaultTo("aberta"))
    .addColumn("ai_run_id", "uuid", (c) => c.references("ai_runs.id").onDelete("set null"))
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table account_objections add constraint account_objections_source_type_check check (source_type in ('reuniao','email','read_ai','manual'))`.execute(
    db,
  );
  await sql`alter table account_objections add constraint account_objections_status_check check (status in ('aberta','resolvida','descartada'))`.execute(
    db,
  );

  await db.schema
    .createIndex("account_objections_org_company_idx")
    .on("account_objections")
    .columns(["organization_id", "company_id"])
    .execute();

  await sql`alter table account_objections enable row level security`.execute(db);
  await sql`alter table account_objections force row level security`.execute(db);
  await sql`create policy account_objections_select on account_objections for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_objections_insert on account_objections for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_objections_update on account_objections for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_objections_delete on account_objections for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on account_objections to cmcrm_app`.execute(db);
  await sql`create trigger account_objections_set_updated_at before update on account_objections for each row execute function set_updated_at()`.execute(
    db,
  );
  await sql`create trigger account_objections_audit after insert or update or delete on account_objections for each row execute function audit_log_capture()`.execute(
    db,
  );

  // === (2) desfazer ação de IA — mecanismo genérico ===========================================
  await db.schema
    .createTable("ai_action_undo_log")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("ai_run_id", "uuid", (c) => c.references("ai_runs.id").onDelete("set null"))
    .addColumn("approval_id", "uuid", (c) => c.references("approvals.id").onDelete("set null"))
    .addColumn("action_type", "text", (c) => c.notNull())
    .addColumn("entity_table", "text", (c) => c.notNull())
    .addColumn("entity_id", "uuid", (c) => c.notNull())
    .addColumn("undo_payload", "jsonb", (c) => c.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn("performed_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("undone_at", "timestamptz")
    .addColumn("undone_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("ai_action_undo_log_org_entity_idx")
    .on("ai_action_undo_log")
    .columns(["organization_id", "entity_table", "entity_id"])
    .execute();
  await db.schema
    .createIndex("ai_action_undo_log_org_undone_idx")
    .on("ai_action_undo_log")
    .columns(["organization_id", "undone_at"])
    .execute();

  await sql`alter table ai_action_undo_log enable row level security`.execute(db);
  await sql`alter table ai_action_undo_log force row level security`.execute(db);
  await sql`create policy ai_action_undo_log_select on ai_action_undo_log for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_action_undo_log_insert on ai_action_undo_log for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_action_undo_log_update on ai_action_undo_log for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_action_undo_log_delete on ai_action_undo_log for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_action_undo_log to cmcrm_app`.execute(db);
  await sql`create trigger ai_action_undo_log_audit after insert or update or delete on ai_action_undo_log for each row execute function audit_log_capture()`.execute(
    db,
  );

  // === (3) nota de voz reusa a tabela/pipeline de reuniões ====================================
  await db.schema
    .alterTable("meetings")
    .addColumn("record_kind", "text", (c) => c.notNull().defaultTo("reuniao"))
    .execute();
  await sql`alter table meetings add constraint meetings_record_kind_check check (record_kind in ('reuniao', 'nota_voz'))`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("meetings").dropColumn("record_kind").execute();
  await db.schema.dropTable("ai_action_undo_log").execute();
  await db.schema.dropTable("account_objections").execute();
}
