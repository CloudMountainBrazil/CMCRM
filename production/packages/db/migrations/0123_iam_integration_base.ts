import { sql, type Kysely } from "kysely";

/**
 * F3-CRM, frente B, onda 1 (CMIaM, 19/11/2026) — a base de integração do CMCRM com o CMIaM.
 * Fontes: CMIaM `docs/03-api-de-maquina.md` §1.3, §4 e §6; `docs/04-modelo-de-dados.md` §13.
 *
 * ## O interruptor é `local` e nada muda enquanto ele estiver lá
 *
 * `iam_integration` guarda o modo POR ORGANIZAÇÃO, e a AUSÊNCIA de linha vale `local`. Esta
 * migration não insere linha nenhuma: depois dela, toda organização existente continua exatamente
 * como estava (sem integração, sem chave, API de máquina fechada, login local intacto). Só o
 * comando `cmiam-integration` cria a linha.
 *
 * ## As cinco tabelas
 *
 * **`iam_integration`** e **`iam_machine_key`** só aceitam ESCRITA da role `cmcrm_iam_admin`
 * (abaixo). `cmcrm_app` só LÊ. Sem isso, o interruptor local e o cadastro de chave fora de banda
 * dependeriam só de código da API — e uma falha na API (ou uma chave de máquina vazada) poderia
 * mudar o modo ou cadastrar a chave que a abre. Quem controla esses dois dados é quem tem acesso
 * ao servidor do produto.
 *
 * **`iam_account_link`**: a réplica do vínculo (`external_id` do CMIaM ↔ `users.id`). Tabela
 * LATERAL de propósito: `users` não ganha coluna, os 73 pontos que referenciam `users.id` não
 * mudam e o gatilho de auditoria de `users` não dispara por vínculo. `ON DELETE CASCADE` de
 * `users.id`: remover a linha da conta leva o vínculo junto.
 *
 * **`iam_machine_jti`**: um `jti` por tentativa assinada, para recusar replay. Retenção até
 * `exp + 90 s` (a limpeza é do verificador, onda seguinte).
 *
 * **`iam_applied_operation`**: a idempotência das rotas de escrita, com lease e `fencing_token`.
 * NÃO guarda nome nem e-mail: `item_result` leva só identificadores e códigos (doc 03 §5).
 *
 * ## Isolamento: o molde da 0084 (`password_history`)
 *
 * RLS habilitada E forçada em todas, e as quatro policies por `current_org_id()`. A busca de
 * `iam_machine_key` por `kid` acontece ANTES de o tenant ser conhecido: o verificador (onda
 * seguinte) lê `organization_id` do payload SEM confiar nele, só para abrir `withTenant`, e depois
 * confere que a chave pertence àquele escopo. Não usa `withAuth()`, que só pode ter um chamador.
 *
 * ## A role `cmcrm_iam_admin`
 *
 * NOSUPERUSER NOBYPASSRLS, criada aqui sem senha (mesma mecânica de `cmcrm_bootstrap`/
 * `cmcrm_retention`): o `bootstrap-roles` sincroniza a senha de `IAM_ADMIN_DATABASE_URL`. Privilégios:
 * `INSERT`/`UPDATE` em `iam_integration` e `iam_machine_key`; `INSERT` em `iam_account_link` (o
 * `bootstrap-link`); `INSERT` em `audit_log` (o comando registra cada ação — a policy de INSERT da
 * 0013 já vale para todas as roles); e `SELECT` NOMINAL de seis colunas de `users` (jamais
 * `password_hash`), para o `bootstrap-link` conferir que a conta é administradora ativa.
 *
 * ## Auditoria: `audit_log.actor_service` e os dois atores
 *
 * - `audit_log.actor_service` (nulo por padrão): o SERVIÇO que agiu, lido da GUC
 *   `app.current_actor_service` (`withTenant({ actorService })`). `actor_user_id` continua sendo o
 *   humano, quando há.
 * - `changes` ganha `actor_machine`, `actor_human` e `os_operator` quando a GUC
 *   `app.current_actor_context` (JSON) os traz. Só essas três chaves entram: o resto do JSON é
 *   ignorado, para um chamador nunca sobrescrever `old`/`new`.
 * - `audit_log_capture_users()`: quando `actor_service = 'cmiam'`, `old`/`new` saem SEM `name`,
 *   `email`, `phone` e `job_title`. `audit_log` é imutável para `cmcrm_app` e sai no export do
 *   tenant, então não há redação em linha depois: o dado pessoal não pode entrar. Os campos que
 *   mudaram continuam identificáveis pelas demais colunas (`status`, `role`, `team_id`...).
 * - `audit_log_capture()` e `audit_log_capture_company_people()` (0035) só ganham as duas colunas.
 *   Os outros gatilhos dedicados (0088 `integration_*`, 0044, 0051, 0053, 0058, 0061, 0068, 0072)
 *   não são tocados pela API de máquina e ficam como estão.
 *
 * ⚠ Não apaga nada do que já está em `audit_log`.
 */

/** Cria as quatro policies do padrão da 0084 numa tabela por `organization_id`. */
async function tenantPolicies(db: Kysely<unknown>, table: string): Promise<void> {
  await sql`alter table ${sql.id(table)} enable row level security`.execute(db);
  await sql`alter table ${sql.id(table)} force row level security`.execute(db);
  await sql`create policy ${sql.id(table + "_select")} on ${sql.id(table)} for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_insert")} on ${sql.id(table)} for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_update")} on ${sql.id(table)} for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_delete")} on ${sql.id(table)} for delete using (organization_id = current_org_id())`.execute(
    db,
  );
}

/**
 * Mesmas policies, mas escrita SÓ da role `cmcrm_iam_admin`: `cmcrm_app` lê (select sem `to`) e
 * não tem privilégio de escrita nem policy que a deixasse escrever.
 */
async function adminOnlyWritePolicies(db: Kysely<unknown>, table: string): Promise<void> {
  await sql`alter table ${sql.id(table)} enable row level security`.execute(db);
  await sql`alter table ${sql.id(table)} force row level security`.execute(db);
  await sql`create policy ${sql.id(table + "_select")} on ${sql.id(table)} for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_admin_insert")} on ${sql.id(table)} for insert to cmcrm_iam_admin with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_admin_update")} on ${sql.id(table)} for update to cmcrm_iam_admin using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'cmcrm_iam_admin') then
        create role cmcrm_iam_admin nosuperuser nocreatedb nocreaterole nobypassrls login password null;
      end if;
    end
    $$
  `.execute(db);
  await sql`grant usage on schema public to cmcrm_iam_admin`.execute(db);

  // --- iam_integration -----------------------------------------------------------------------
  await db.schema
    .createTable("iam_integration")
    .addColumn("organization_id", "uuid", (c) =>
      c.primaryKey().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("integration_mode", "text", (c) => c.notNull().defaultTo("local"))
    .addColumn("frozen_at", "timestamptz")
    .addColumn("emergency_window_until", "timestamptz")
    .addColumn("issuer", "text")
    .addColumn("contract_version", "text")
    .addColumn("changed_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("changed_by_kind", "text", (c) => c.notNull().defaultTo("os_operator"))
    .addCheckConstraint(
      "iam_integration_mode_check",
      sql`integration_mode in ('local', 'preparing', 'managed', 'frozen')`,
    )
    .addCheckConstraint(
      "iam_integration_changed_by_kind_check",
      sql`changed_by_kind in ('os_operator', 'local_admin')`,
    )
    .execute();
  await adminOnlyWritePolicies(db, "iam_integration");
  await sql`grant select on iam_integration to cmcrm_app`.execute(db);
  await sql`grant select, insert, update on iam_integration to cmcrm_iam_admin`.execute(db);

  // --- iam_account_link ----------------------------------------------------------------------
  await db.schema
    .createTable("iam_account_link")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("account_link_id", "uuid", (c) => c.notNull())
    .addColumn("local_user_id", "uuid", (c) =>
      c.notNull().references("users.id").onDelete("cascade"),
    )
    .addColumn("external_id", "uuid", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull().defaultTo("active"))
    .addColumn("last_known_epoch", "bigint")
    .addColumn("linked_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("frozen_at", "timestamptz")
    .addPrimaryKeyConstraint("iam_account_link_pkey", ["organization_id", "account_link_id"])
    .addUniqueConstraint("iam_account_link_user_uq", ["organization_id", "local_user_id"])
    .addUniqueConstraint("iam_account_link_external_uq", ["organization_id", "external_id"])
    .addCheckConstraint("iam_account_link_status_check", sql`status in ('active', 'frozen')`)
    .execute();
  await tenantPolicies(db, "iam_account_link");
  await sql`grant select, insert, update, delete on iam_account_link to cmcrm_app`.execute(db);
  await sql`grant select, insert on iam_account_link to cmcrm_iam_admin`.execute(db);

  // --- iam_machine_key -----------------------------------------------------------------------
  await db.schema
    .createTable("iam_machine_key")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("kid", "text", (c) => c.notNull())
    .addColumn("key_class", "text", (c) => c.notNull())
    /** Coordenada `x` da JWK Ed25519 (32 bytes, base64url sem preenchimento). Só a pública. */
    .addColumn("public_key", "text", (c) => c.notNull())
    .addColumn("not_before", "timestamptz", (c) => c.notNull())
    .addColumn("not_after", "timestamptz", (c) => c.notNull())
    .addColumn("revoked_at", "timestamptz")
    .addColumn("added_by", "text", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint("iam_machine_key_pkey", ["organization_id", "kid"])
    .addCheckConstraint(
      "iam_machine_key_class_check",
      sql`key_class in ('read', 'write', 'admin', 'contingency')`,
    )
    .addCheckConstraint("iam_machine_key_window_check", sql`not_after > not_before`)
    .execute();
  // Única NO BANCO, inclusive entre organizações e inclusive depois de revogada: prende a chave a
  // um único escopo e faz "voltar a preparing exige chaves novas" valer sem depender de código.
  await sql`create unique index iam_machine_key_public_key_uq on iam_machine_key (public_key)`.execute(
    db,
  );
  await sql`create index iam_machine_key_kid_idx on iam_machine_key (kid)`.execute(db);
  await adminOnlyWritePolicies(db, "iam_machine_key");
  await sql`grant select on iam_machine_key to cmcrm_app`.execute(db);
  await sql`grant select, insert, update on iam_machine_key to cmcrm_iam_admin`.execute(db);

  // --- iam_machine_jti -----------------------------------------------------------------------
  await db.schema
    .createTable("iam_machine_jti")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("jti", "text", (c) => c.notNull())
    .addColumn("expires_at", "timestamptz", (c) => c.notNull())
    .addPrimaryKeyConstraint("iam_machine_jti_pkey", ["organization_id", "jti"])
    .execute();
  await sql`create index iam_machine_jti_expires_idx on iam_machine_jti (expires_at)`.execute(db);
  await tenantPolicies(db, "iam_machine_jti");
  await sql`grant select, insert, delete on iam_machine_jti to cmcrm_app`.execute(db);

  // --- iam_applied_operation -----------------------------------------------------------------
  await db.schema
    .createTable("iam_applied_operation")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("idempotency_key", "text", (c) => c.notNull())
    /** SHA-256 de `htm \n htp \n body_sha256` (doc 03 §5). */
    .addColumn("request_sha256", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull().defaultTo("in_progress"))
    .addColumn("lease_expires_at", "timestamptz", (c) => c.notNull())
    .addColumn("fencing_token", "bigint", (c) => c.notNull().defaultTo(1))
    /** Só identificadores e códigos — nunca nome nem e-mail (doc 03 §5). */
    .addColumn("item_result", "jsonb")
    .addColumn("applied_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint("iam_applied_operation_pkey", ["organization_id", "idempotency_key"])
    .addCheckConstraint(
      "iam_applied_operation_status_check",
      sql`status in ('in_progress', 'completed', 'rejected')`,
    )
    .execute();
  await sql`create index iam_applied_operation_created_idx on iam_applied_operation (created_at)`.execute(
    db,
  );
  await tenantPolicies(db, "iam_applied_operation");
  await sql`grant select, insert, update, delete on iam_applied_operation to cmcrm_app`.execute(db);

  // --- grants da role do comando local -------------------------------------------------------
  await sql`grant insert on audit_log to cmcrm_iam_admin`.execute(db);
  await sql`grant select (id, organization_id, email, role, status, is_master_email) on users to cmcrm_iam_admin`.execute(
    db,
  );

  // --- auditoria: coluna e funções ------------------------------------------------------------
  await db.schema.alterTable("audit_log").addColumn("actor_service", "text").execute();

  await sql`
    create or replace function audit_actor_context() returns jsonb as $$
    declare
      v_raw text;
      v_ctx jsonb;
    begin
      v_raw := nullif(current_setting('app.current_actor_context', true), '');
      if v_raw is null then
        return '{}'::jsonb;
      end if;
      begin
        v_ctx := v_raw::jsonb;
      exception when others then
        return '{}'::jsonb;
      end;
      if jsonb_typeof(v_ctx) <> 'object' then
        return '{}'::jsonb;
      end if;
      return coalesce(
        (select jsonb_object_agg(e.key, e.value)
           from jsonb_each(v_ctx) as e
          where e.key in ('actor_machine', 'actor_human', 'os_operator')),
        '{}'::jsonb
      );
    end;
    $$ language plpgsql stable
  `.execute(db);

  await sql`
    create or replace function audit_log_capture() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
      v_request_id text;
      v_trace_id text;
      v_actor_service text;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');
      v_actor_service := nullif(current_setting('app.current_actor_service', true), '');
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id, actor_service)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end,
                            'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end)
          || audit_actor_context(),
        v_request_id,
        v_trace_id,
        v_actor_service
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
      v_actor_service text;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');
      v_actor_service := nullif(current_setting('app.current_actor_service', true), '');
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id, actor_service)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.person_id, old.person_id),
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end,
                            'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end)
          || audit_actor_context(),
        v_request_id,
        v_trace_id,
        v_actor_service
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  // `users`: além do `password_hash` (0088), sai o dado pessoal quando quem age é o CMIaM.
  await sql`
    create or replace function audit_log_capture_users() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
      v_request_id text;
      v_trace_id text;
      v_actor_service text;
      v_old jsonb;
      v_new jsonb;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');
      v_actor_service := nullif(current_setting('app.current_actor_service', true), '');
      v_old := case when tg_op = 'INSERT' then null else (to_jsonb(old) - 'password_hash') end;
      v_new := case when tg_op = 'DELETE' then null else (to_jsonb(new) - 'password_hash') end;
      if v_actor_service = 'cmiam' then
        v_old := v_old - 'name' - 'email' - 'phone' - 'job_title';
        v_new := v_new - 'name' - 'email' - 'phone' - 'job_title';
      end if;
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id, actor_service)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object('old', v_old, 'new', v_new) || audit_actor_context(),
        v_request_id,
        v_trace_id,
        v_actor_service
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Funções de volta ao corpo anterior: `audit_log_capture*()` da 0035 e `_users` da 0088.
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

  await sql`drop function if exists audit_actor_context()`.execute(db);
  await db.schema.alterTable("audit_log").dropColumn("actor_service").execute();

  await sql`revoke select (id, organization_id, email, role, status, is_master_email) on users from cmcrm_iam_admin`.execute(
    db,
  );
  await sql`revoke insert on audit_log from cmcrm_iam_admin`.execute(db);

  await db.schema.dropTable("iam_applied_operation").ifExists().execute();
  await db.schema.dropTable("iam_machine_jti").ifExists().execute();
  await db.schema.dropTable("iam_machine_key").ifExists().execute();
  await db.schema.dropTable("iam_account_link").ifExists().execute();
  await db.schema.dropTable("iam_integration").ifExists().execute();

  // A role fica (é do cluster, como `cmcrm_retention` na 0038): só perde o acesso ao schema.
  await sql`revoke usage on schema public from cmcrm_iam_admin`.execute(db);
}
