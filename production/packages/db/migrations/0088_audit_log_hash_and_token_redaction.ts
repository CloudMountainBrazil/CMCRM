import { Kysely, sql } from "kysely";

/**
 * Bug reportado pelo dono, 24/09/2026: "isso não pode acontecer numa instalação nova" — o
 * trigger genérico `audit_log_capture()` (migration 0013) grava `to_jsonb(old)`/`to_jsonb(new)`
 * da linha INTEIRA. `users` está em `UPDATE_DELETE_ONLY_AUDIT_TABLES` desde a 0013, e a 0084
 * acrescentou `users.password_hash` — a partir dali, **todo UPDATE em um usuário copia o hash
 * da senha dele para `audit_log`**.
 *
 * A combinação que torna isto sério (mesmos três pontos do raciocínio da 0051):
 *   1. `audit_log` é imutável para `cmcrm_app` (só `cmcrm_retention` tem DELETE, migration 0013);
 *   2. `audit_log` está em `EXPORTED_TABLES` — o hash sai do perímetro no export do tenant;
 *   3. a redação do export (`modules/privacy/tenant-export.ts`) protege `users.password_hash` na
 *      tabela `users`, mas não enxerga a cópia dentro de `audit_log` — protege o lugar errado.
 *
 * --- Levantamento: que outras tabelas usam o mesmo trigger genérico -----------------------
 * `audit_log_capture()` está anexada, hoje, a `companies`, `people`, `leads`, `opportunities`,
 * `tasks`, `activities`, `communications`, `meetings`, `documents`, `products`, `proposals`,
 * `proposal_items`, `approvals`, `approval_items` (0013), `teams`/`users` (0013, update/delete),
 * `integration_connections`/`integration_watches`/`ai_agent_settings`/`ai_knowledge_entries`/
 * `ai_memory_entries` (0015), `economic_groups`/`economic_group_key_people` (0016),
 * `sales_targets` (0025), `report_definitions` (0026), `ai_saved_analyses` (0027),
 * `copilot_conversations`/`copilot_messages` (0028), `permission_profiles` (0036),
 * `data_retention_policies`/`data_subject_requests` (0038), `organization_holidays` (0041),
 * `approval_tiers` (0042), `taxonomy_terms`/`notification_templates` (0043),
 * `account_objections`/`ai_action_undo_log` (0057), `today_digest_preferences` (0062).
 * `company_enrichment_fields` (0050) já foi corrigida por projeção própria na 0051.
 *
 * Verificação de coluna sensível em cada uma (leitura da migration de criação): só duas outras
 * tabelas têm coluna do mesmo tipo — **`integration_connections`** (`access_token_encrypted`,
 * `refresh_token_encrypted`, migration 0009) e **`integration_watches`**
 * (`client_state_encrypted`, migration 0009). O valor já é cifrado em repouso, mas a mesma
 * lógica da 0040 (`ai_credentials`) se aplica: material criptográfico não tem por que existir
 * duplicado num ledger imutável e exportável — se a chave de cifragem algum dia vazar, toda
 * cópia em `audit_log` também vira texto recuperável, sem o DELETE que a tabela de origem tem.
 * As demais tabelas da lista não têm hash, segredo, token nem ciphertext em nenhuma coluna
 * (conferido migration a migration).
 *
 * --- A correção: mesmo padrão de 0040/0044/0051, uma função por tabela ---------------------
 * Cada tabela ganha sua própria função `audit_log_capture_<tabela>()` — cópia do corpo genérico
 * com `to_jsonb(x) - 'coluna_sensível' - ...` na montagem de `changes`. O trigger é trocado
 * (drop + create) para apontar para a função nova; a tabela `audit_log` e o restante do ledger
 * não mudam. `changes.new`/`changes.old` continuam trazendo toda coluna não sensível — quem
 * mudou e quais campos mudaram continua auditável, só o segredo sai da fotografia.
 *
 * Alternativa descartada: mover `password_hash` para uma tabela própria sem trigger (como
 * `password_history`/`user_sessions`, 0084, que nunca tiveram trigger genérico anexado). Funciona,
 * mas exige reescrever toda leitura/escrita de `password_hash` em `AuthService` e as migrations
 * que a referenciam, para consertar um vazamento que a projeção resolve sem tocar em código de
 * aplicação nenhum. A projeção é a correção mínima que fecha o vazamento sem abrir superfície nova.
 *
 * ⚠ Não apaga o que já está em `audit_log` — isso é decisão do dono (mesma ressalva da 0051), e
 * exige a role `cmcrm_retention`, que este `up()` não usa.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- users: fecha o vazamento de password_hash ------------------------------------------
  await sql`
    create or replace function audit_log_capture_users() returns trigger as $$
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
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else (to_jsonb(old) - 'password_hash') end,
                            'new', case when tg_op = 'DELETE' then null else (to_jsonb(new) - 'password_hash') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`drop trigger if exists audit_users on users`.execute(db);
  await sql`
    create trigger audit_users after update or delete on users
    for each row execute function audit_log_capture_users()
  `.execute(db);

  // --- integration_connections: fecha a cópia de token cifrado ----------------------------
  await sql`
    create or replace function audit_log_capture_integration_connections() returns trigger as $$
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
          'old', case when tg_op = 'INSERT' then null
                      else (to_jsonb(old) - 'access_token_encrypted' - 'refresh_token_encrypted') end,
          'new', case when tg_op = 'DELETE' then null
                      else (to_jsonb(new) - 'access_token_encrypted' - 'refresh_token_encrypted') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`drop trigger if exists audit_integration_connections on integration_connections`.execute(
    db,
  );
  await sql`
    create trigger audit_integration_connections after insert or update or delete on integration_connections
    for each row execute function audit_log_capture_integration_connections()
  `.execute(db);

  // --- integration_watches: fecha a cópia do segredo compartilhado do webhook -------------
  await sql`
    create or replace function audit_log_capture_integration_watches() returns trigger as $$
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
          'old', case when tg_op = 'INSERT' then null else (to_jsonb(old) - 'client_state_encrypted') end,
          'new', case when tg_op = 'DELETE' then null else (to_jsonb(new) - 'client_state_encrypted') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`drop trigger if exists audit_integration_watches on integration_watches`.execute(db);
  await sql`
    create trigger audit_integration_watches after insert or update or delete on integration_watches
    for each row execute function audit_log_capture_integration_watches()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_integration_watches on integration_watches`.execute(db);
  await sql`
    create trigger audit_integration_watches after insert or update or delete on integration_watches
    for each row execute function audit_log_capture()
  `.execute(db);
  await sql`drop function if exists audit_log_capture_integration_watches()`.execute(db);

  await sql`drop trigger if exists audit_integration_connections on integration_connections`.execute(
    db,
  );
  await sql`
    create trigger audit_integration_connections after insert or update or delete on integration_connections
    for each row execute function audit_log_capture()
  `.execute(db);
  await sql`drop function if exists audit_log_capture_integration_connections()`.execute(db);

  await sql`drop trigger if exists audit_users on users`.execute(db);
  await sql`
    create trigger audit_users after update or delete on users
    for each row execute function audit_log_capture()
  `.execute(db);
  await sql`drop function if exists audit_log_capture_users()`.execute(db);
}
