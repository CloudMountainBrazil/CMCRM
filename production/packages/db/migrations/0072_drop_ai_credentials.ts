import { Kysely, sql } from "kysely";

/**
 * Fase 4 do doc 14 (D11/D17) — `ai_credentials` (migration 0040) é REMOVIDA, e a função que ela
 * cumpria é reposta no CMSaaS, não deixada sem substituto.
 *
 * ## Por que a tabela existia e por que deixa de ser necessária
 *
 * `ai_credentials` guardava a chave de API própria da organização, por provedor, para que os
 * agentes pudessem rodar com a credencial do cliente em vez do pool. Com D11 (proxy de IA
 * obrigatório: toda chamada do CMCRM passa pelo ai-proxy do CMSaaS), essa credencial não é mais
 * usada em NENHUM caminho de produção — `requireOpenAiKey()` foi removida de
 * `infra/temporal/src/activities.ts` na mesma fase, e era o único consumidor real do resultado
 * desta tabela.
 *
 * ## Por que remover, e não deixar como "fallback nunca usado"
 *
 * Foi a pergunta explícita ao dono, e a resposta foi categórica: *"toda chamada de IA deve
 * passar pelo CMSaaS. Como vou bilhetar?"*. Uma chave própria parada aqui seria exatamente o
 * caminho por onde o gasto voltaria a escapar da governança — código que só executa quando
 * alguém decide contornar a regra, e que ninguém está olhando quando isso acontece.
 *
 * ## Onde a função foi reposta
 *
 * `InstallationAiProviderCredential`, no banco do CMSaaS (`fleet-manager`), já existe e já é
 * usada por `getProxyApiKey()` — a chave da instalação vence o pool quando cadastrada, e a
 * cobrança continua sendo registrada, porque a chamada continua passando pelo proxy. Não é
 * "remover sem repor": é mover a função para o lado da fronteira onde ela não fura a conta.
 *
 * ## O que este DOWN não faz, e por que
 *
 * Não tenta recuperar nenhuma chave: `api_key_ciphertext` é cifrada com
 * `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` da instalação, e a Fase 1 desta mesma frente já declarou
 * a tabela como fonte de risco (auditoria da Fase 1, `EXCLUDED_TABLES_REASON` em
 * `tenant-export.ts`) — não é dado que se queira preservar num rollback. Uma organização que
 * ainda quisesse usar chave própria passa a cadastrá-la no CMSaaS.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists ai_credentials_audit on ai_credentials`.execute(db);
  await sql`drop function if exists audit_log_capture_ai_credentials()`.execute(db);
  await sql`drop trigger if exists ai_credentials_set_updated_at on ai_credentials`.execute(db);
  await db.schema.dropTable("ai_credentials").ifExists().execute();
}

/**
 * Recria a tabela vazia, no mesmo formato da migration 0040 (sem a migração de dado de
 * `organizations.ai_byo_*`, que já não existe desde então). Não recupera nenhuma linha: ver o
 * motivo no cabeçalho do `up`.
 */
export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("ai_credentials")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("provider", "text", (c) => c.notNull())
    .addColumn("api_key_ciphertext", "text", (c) => c.notNull())
    .addColumn("masked_hint", "text")
    .addColumn("configured_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("configured_by_user_id", "uuid", (c) =>
      c.references("users.id").onDelete("set null"),
    )
    .addColumn("last_test_at", "timestamptz")
    .addColumn("last_test_ok", "boolean")
    .addColumn("last_test_model", "text")
    .addColumn("last_test_error", "text")
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("ai_credentials_org_provider_key", ["organization_id", "provider"])
    .execute();

  await db.schema
    .createIndex("ai_credentials_org_idx")
    .on("ai_credentials")
    .columns(["organization_id"])
    .execute();

  await sql`
    create trigger ai_credentials_set_updated_at
      before update on ai_credentials
      for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table ai_credentials enable row level security`.execute(db);
  await sql`alter table ai_credentials force row level security`.execute(db);
  await sql`create policy ai_credentials_select on ai_credentials for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_credentials_insert on ai_credentials for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_credentials_update on ai_credentials for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_credentials_delete on ai_credentials for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_credentials to cmcrm_app`.execute(db);

  await sql`
    create or replace function audit_log_capture_ai_credentials() returns trigger as $$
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
                      else (to_jsonb(old) - 'api_key_ciphertext' - 'masked_hint') end,
          'new', case when tg_op = 'DELETE' then null
                      else (to_jsonb(new) - 'api_key_ciphertext' - 'masked_hint') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`
    create trigger ai_credentials_audit
      after insert or update or delete on ai_credentials
      for each row execute function audit_log_capture_ai_credentials()
  `.execute(db);
}
