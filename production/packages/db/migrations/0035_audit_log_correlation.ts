import { Kysely, sql } from "kysely";

/**
 * Fase 6, item 4 (doc 10 §3, programa de engenharia): correlaciona o ledger de auditoria
 * (imutável desde a migration 0013, Fase 11) com o log estruturado/tracing desta fase
 * (`request_id`/`trace_id`) — objetivo do item: um incidente rastreável do log até a
 * linha de auditoria e vice-versa.
 *
 * Aditiva e de baixo risco sobre uma tabela imutável real:
 * - Só `ADD COLUMN ... NULL` (sem default, sem `NOT NULL`) — nunca precisa reescrever
 *   nenhuma linha existente da tabela, nenhum lock exclusivo prolongado.
 * - `CREATE OR REPLACE FUNCTION` nas duas funções de trigger já existentes
 *   (`audit_log_capture()`/`audit_log_capture_company_people()`) — os triggers já
 *   anexados a cada tabela (migrations 0013/0015) continuam válidos sem qualquer `DROP
 *   TRIGGER`/`CREATE TRIGGER`: um trigger referencia a função pelo NOME, não por uma cópia
 *   congelada do corpo, então toda tabela que já dispara `audit_log_capture()` passa a
 *   gravar as duas colunas novas automaticamente, sem precisar re-registrar nada.
 * - Mesmo padrão já provado de leitura opcional de GUC (`nullif(current_setting(...,
 *   true), '')`) usado por `actor_user_id` — ausente (jobs de sistema/scheduler, ou
 *   `OTEL_SDK_DISABLED=true` para `trace_id`) grava `null`, nunca quebra o INSERT.
 *
 * RLS/GRANT da tabela (migration 0013) não muda — colunas novas herdam a mesma política
 * de select/insert já existente, nenhuma policy nova necessária.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("audit_log")
    .addColumn("request_id", "text", (c) => c)
    .addColumn("trace_id", "text", (c) => c)
    .execute();

  // Índice parcial (só linhas com request_id/trace_id não nulo) — consulta real do
  // programa é "dado este request_id/trace_id de um log, ache a linha de auditoria",
  // nunca uma varredura completa da tabela por essas colunas.
  await sql`create index audit_log_request_id_idx on audit_log (request_id) where request_id is not null`.execute(
    db,
  );
  await sql`create index audit_log_trace_id_idx on audit_log (trace_id) where trace_id is not null`.execute(
    db,
  );

  await sql`
    create or replace function audit_log_capture() returns trigger as $$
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
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end,
                            'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`
    create or replace function audit_log_capture_company_people() returns trigger as $$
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
        coalesce(new.person_id, old.person_id),
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end,
                            'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Reverte as funções ao shape da migration 0013 (sem request_id/trace_id).
  await sql`
    create or replace function audit_log_capture() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end,
                            'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end)
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`
    create or replace function audit_log_capture_company_people() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.person_id, old.person_id),
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end,
                            'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end)
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`drop index if exists audit_log_trace_id_idx`.execute(db);
  await sql`drop index if exists audit_log_request_id_idx`.execute(db);
  await db.schema.alterTable("audit_log").dropColumn("trace_id").dropColumn("request_id").execute();
}
