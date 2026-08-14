import { sql, type Kysely } from "kysely";

/**
 * Fase 7 do doc 14 — integração Read.ai (backend completo). Reunião gravada por um provedor
 * EXTERNO (Read.ai) manda um webhook com resumo/transcrição/capítulos/participantes/tópicos; o
 * CMCRM tenta casar aquela reunião com a empresa/oportunidade certa e, quando consegue, dispara
 * o MESMO caminho real que já existe para reunião interna (`triggerMeetingAgentRun` →
 * `sync_meeting_to_crm` → aprovação humana → tarefas/contatos/objeções reais).
 *
 * --- Por que uma tabela dedicada, não `integration_settings` -------------------------------
 * `integration_settings` (migration 0044, `storage: "generic"` do catálogo) segue guardando a
 * CONFIGURAÇÃO da integração (segredo do webhook, janela de comparação, fonte preferida) — é
 * onde o comentário de `integration-catalog.ts` já previa Read.ai. Esta tabela aqui é outra
 * coisa: uma linha por REUNIÃO recebida (dado de negócio real, não configuração), com o mesmo
 * ciclo de vida de `meetings`/`account_objections`. Fundir os dois seria misturar "como a
 * integração está configurada" (1 linha por organização) com "o que ela recebeu" (N linhas).
 *
 * --- Idempotência ----------------------------------------------------------------------------
 * `unique (organization_id, external_meeting_id)` — prática comum de provedores de webhook é
 * reentregar o mesmo evento (rede instável, retry automático do lado deles); o
 * `external_meeting_id` (id da reunião no Read.ai) é a chave natural de deduplicação, mesmo
 * espírito de `wa_message_id` no WhatsApp.
 *
 * --- Auditoria com função DEDICADA, não o trigger genérico ---------------------------------
 * `transcript` é fala transcrita de terceiros (dado pessoal, LGPD) — o trigger genérico
 * (`audit_log_capture()`) gravaria `to_jsonb(new)` inteiro a cada UPDATE, duplicando a
 * transcrição completa dentro de `audit_log` (ledger imutável, de onde não se apaga por
 * retenção comum) toda vez que o status mudasse. Mesma disciplina já usada para
 * `secret_ciphertext` em `integration_settings` (migration 0044) e para os campos grandes de
 * `ai_credentials`: função própria que projeta `transcript` para fora do `to_jsonb`.
 *
 * --- `has_dual_analysis` ----------------------------------------------------------------------
 * `true` quando, ao casar este registro com um `meetings.id` real, aquela reunião JÁ tinha
 * `briefing_summary` preenchido pelo pipeline interno do CMCRM — ou seja, as duas fontes (Read.
 * ai e o processamento interno) cobriram a MESMA reunião. É o que evita disparar o agente
 * `reunioes` duas vezes para o mesmo conteúdo (custo de IA duplicado + segunda aprovação
 * redundante) e é o contador que decide quando parar de gerar as duas análises e cobrar do
 * admin uma decisão (`integration_settings.config.dualAnalysisWindow`/`preferredAnalysisSource`,
 * ver `integration-catalog.ts`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("readai_meetings")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("external_meeting_id", "text", (c) => c.notNull())
    .addColumn("meeting_id", "uuid", (c) => c.references("meetings.id").onDelete("set null"))
    .addColumn("company_id", "uuid", (c) => c.references("companies.id").onDelete("set null"))
    .addColumn("opportunity_id", "uuid", (c) =>
      c.references("opportunities.id").onDelete("set null"),
    )
    .addColumn("status", "text", (c) => c.notNull().defaultTo("nao_associada"))
    .addColumn("summary", "text")
    .addColumn("transcript", "text")
    .addColumn("chapters", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn("action_items", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn("participants", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn("topics", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn("has_dual_analysis", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("matched_at", "timestamptz")
    .addColumn("matched_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("match_method", "text")
    .addColumn("received_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table readai_meetings add constraint readai_meetings_status_check check (status in ('nao_associada','associada','descartada'))`.execute(
    db,
  );
  await sql`alter table readai_meetings add constraint readai_meetings_match_method_check check (match_method is null or match_method in ('automatico_dominio_e_oportunidade_unica','manual'))`.execute(
    db,
  );

  await db.schema
    .createIndex("readai_meetings_org_external_id_key")
    .on("readai_meetings")
    .columns(["organization_id", "external_meeting_id"])
    .unique()
    .execute();
  await db.schema
    .createIndex("readai_meetings_org_status_idx")
    .on("readai_meetings")
    .columns(["organization_id", "status"])
    .execute();

  await sql`alter table readai_meetings enable row level security`.execute(db);
  await sql`alter table readai_meetings force row level security`.execute(db);
  await sql`create policy readai_meetings_select on readai_meetings for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy readai_meetings_insert on readai_meetings for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy readai_meetings_update on readai_meetings for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy readai_meetings_delete on readai_meetings for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on readai_meetings to cmcrm_app`.execute(db);
  await sql`create trigger readai_meetings_set_updated_at before update on readai_meetings for each row execute function set_updated_at()`.execute(
    db,
  );

  // Auditoria dedicada — projeta `transcript` para fora do `to_jsonb`, mesmo padrão de
  // `audit_log_capture_integration_settings()` (migration 0044) para `secret_ciphertext`.
  await sql`
    create or replace function audit_log_capture_readai_meetings() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
      v_request_id text;
      v_trace_id text;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object(
          'old', case when tg_op = 'INSERT' then null else (to_jsonb(old) - 'transcript') end,
          'new', case when tg_op = 'DELETE' then null else (to_jsonb(new) - 'transcript') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`
    create trigger readai_meetings_audit
      after insert or update or delete on readai_meetings
      for each row execute function audit_log_capture_readai_meetings()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists readai_meetings_audit on readai_meetings`.execute(db);
  await sql`drop function if exists audit_log_capture_readai_meetings()`.execute(db);
  await db.schema.dropTable("readai_meetings").execute();
}
