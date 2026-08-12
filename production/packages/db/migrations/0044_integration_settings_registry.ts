import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 2 e 4 / decisão D04) — armazenamento genérico
 * do **catálogo extensível de integrações**: "nova integração é uma entrada, não uma tela".
 *
 * --- Por que uma tabela genérica, e por que ela NÃO absorve as existentes ------------------
 * O repositório já tem três tabelas de conexão, cada uma com forma própria porque os dados são
 * de fato incompatíveis: `integration_connections` (OAuth Google/Microsoft: token, refresh,
 * scopes, expiração), `integration_custom_email_connections` (IMAP/SMTP: host, porta, TLS,
 * usuário) e `integration_calendar_connections` (OAuth escopado a `calendar.events`, com
 * granularidade por usuário que `integration_connections` não tem). Fundir as três num jsonb
 * seria perder tipagem, constraint e índice em cima de dado que já funciona.
 *
 * Então o **registry é código** (catálogo em `integrations/integration-catalog.ts`: chave, nome,
 * aba, campos, como se verifica se está configurada) e cada entrada declara **onde** seu estado
 * mora. Esta tabela é a opção "genérica", para integrações que precisam de configuração simples
 * e não têm tabela dedicada — hoje o **gate do Pre-Sales** (escopo 4) e amanhã Read.ai (§4.3
 * item 4) ou a credencial Econodata por organização (D05, Fase 4) sem uma migration nova cada.
 *
 * --- Por que o WhatsApp continua em colunas de `organizations` -----------------------------
 * Motivo técnico duro, não preferência: o webhook de entrada do WhatsApp resolve o tenant a
 * partir do `phone_number_id` do payload **antes de existir contexto de organização**
 * (`communications-webhook.controller.ts:94`). Toda tabela desta fase tem RLS `force` filtrando
 * por `current_org_id()` — uma consulta que precisa DESCOBRIR a organização não pode viver atrás
 * dessa policy, é um impasse circular. `organizations.whatsapp_phone_number_id` fica sendo o
 * índice de resolução, e a entrada do catálogo para WhatsApp declara
 * `storage: "organization_columns"`. Uma fonte de verdade, com o registry apenas delegando —
 * nunca uma cópia em jsonb ao lado da coluna que o webhook lê.
 *
 * --- Segredo ------------------------------------------------------------------------------
 * `secret_ciphertext` usa a MESMA chave AES-256-GCM de `integrations`/`ai_credentials`
 * (`INTEGRATIONS_TOKEN_ENCRYPTION_KEY`). Write-only, igual ao D03: nunca volta ao front, e o
 * `config` jsonb é o que a tela lê — por isso **nenhum campo marcado como segredo no catálogo
 * pode ser gravado em `config`**, é o serviço que separa os dois.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("integration_settings")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // Chave do catálogo em código (ex. 'presales', 'readai'). Texto: entrada nova não é migration.
    .addColumn("integration_key", "text", (c) => c.notNull())
    // Ligada/desligada pelo admin. Separado de "configurada": dá para preencher a configuração
    // e deixar desligada, e dá para desligar sem perder a configuração.
    .addColumn("enabled", "boolean", (c) => c.notNull().defaultTo(false))
    // Campos NÃO sensíveis declarados pelo catálogo. `{}` = nada configurado ainda.
    .addColumn("config", "jsonb", (c) => c.notNull().defaultTo(sql`'{}'::jsonb`))
    // Campos sensíveis, cifrados juntos num único blob (um objeto JSON cifrado). Nulo = sem
    // segredo cadastrado.
    .addColumn("secret_ciphertext", "text")
    .addColumn("configured_at", "timestamptz")
    .addColumn("configured_by_user_id", "uuid", (c) =>
      c.references("users.id").onDelete("set null"),
    )
    // Resultado do último teste de conexão, quando a integração declara um teste no catálogo.
    // Mesma disciplina de `ai_credentials`: mensagem já sanitizada, nunca o corpo cru do
    // fornecedor (Médio de segurança corrigido na Fase 2).
    .addColumn("last_test_at", "timestamptz")
    .addColumn("last_test_ok", "boolean")
    .addColumn("last_test_error", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("integration_settings_org_key_key", ["organization_id", "integration_key"])
    .execute();

  await db.schema
    .createIndex("integration_settings_org_idx")
    .on("integration_settings")
    .columns(["organization_id"])
    .execute();

  await sql`
    create trigger integration_settings_set_updated_at
      before update on integration_settings
      for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table integration_settings enable row level security`.execute(db);
  await sql`alter table integration_settings force row level security`.execute(db);
  await sql`create policy integration_settings_select on integration_settings for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_settings_insert on integration_settings for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_settings_update on integration_settings for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_settings_delete on integration_settings for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on integration_settings to cmcrm_app`.execute(db);

  /**
   * Auditoria com função própria, pelo mesmo motivo de `ai_credentials`: o trigger genérico
   * gravaria `to_jsonb(new)` inteiro, e aqui isso incluiria `secret_ciphertext`. A projeção
   * remove o segredo e mantém o resto (quem ligou o quê, quando, resultado do teste).
   */
  await sql`
    create or replace function audit_log_capture_integration_settings() returns trigger as $$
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
          'old', case when tg_op = 'INSERT' then null else (to_jsonb(old) - 'secret_ciphertext') end,
          'new', case when tg_op = 'DELETE' then null else (to_jsonb(new) - 'secret_ciphertext') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`
    create trigger integration_settings_audit
      after insert or update or delete on integration_settings
      for each row execute function audit_log_capture_integration_settings()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists integration_settings_audit on integration_settings`.execute(db);
  await sql`drop function if exists audit_log_capture_integration_settings()`.execute(db);
  await db.schema.dropTable("integration_settings").execute();
}
