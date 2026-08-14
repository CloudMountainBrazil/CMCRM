import { Kysely, sql } from "kysely";

/**
 * Fase 1 do plano de produção (doc 14 §2 item 4): LGPD e retenção — a área onde o doc 14
 * §4.1 registrou **zero linhas** no repositório inteiro. Três peças novas:
 *
 * 1. `data_retention_policies` — política por tipo de dado e POR ORGANIZAÇÃO (nunca uma env
 *    var global, erro já cometido com o SLA e registrado para a Fase 3). Chega **desligada**
 *    (`enabled = false`): expurgo é irreversível e nenhuma organização existente pode perder
 *    dado por causa de um default nosso. Enquanto o admin não liga, a varredura não apaga
 *    nada daquele tipo.
 * 2. `data_subject_requests` — o registro formal do direito do titular (art. 18 da LGPD):
 *    quem pediu, sobre quem, o que foi executado e quando. Sem isso "atender ao titular" não
 *    é auditável, que é o ponto do requisito.
 * 3. `anonymized_at` em `people`/`leads` — anonimizar em vez de apagar preserva o histórico
 *    comercial agregado (a oportunidade continua existindo e somando no funil) sem manter o
 *    dado pessoal. É a mesma decisão tomada para `users` removidos na migration 0037.
 *
 * **Role `cmcrm_retention`** (mesma disciplina de privilégio mínimo de `cmcrm_bootstrap`,
 * migration 0003): `audit_log` é imutável por construção desde a migration 0013 — `cmcrm_app`
 * tem GRANT apenas de `select, insert` e não existe policy de UPDATE/DELETE. Retenção de
 * `audit_log` é requisito desta fase, mas dar DELETE a `cmcrm_app` destruiria a garantia de
 * imutabilidade do ledger para TODO o código da aplicação. Em vez disso, uma role nova com um
 * único poder (apagar linha de `audit_log`, e ainda assim só dentro do tenant corrente, via
 * as mesmas GUCs de `withTenant()`), usada por um pool dedicado que só a varredura de
 * retenção abre. Todo o resto do expurgo roda como `cmcrm_app` normalmente, porque as demais
 * tabelas já lhe dão DELETE.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("data_retention_policies")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("data_type", "text", (c) => c.notNull())
    .addColumn("retention_days", "integer", (c) => c.notNull())
    .addColumn("enabled", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("updated_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("data_retention_policies_org_type_key", ["organization_id", "data_type"])
    .execute();

  await sql`alter table data_retention_policies add constraint data_retention_policies_days_check check (retention_days >= 1 and retention_days <= 36500)`.execute(
    db,
  );

  await sql`alter table data_retention_policies enable row level security`.execute(db);
  await sql`alter table data_retention_policies force row level security`.execute(db);
  await sql`create policy data_retention_policies_select on data_retention_policies for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy data_retention_policies_insert on data_retention_policies for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy data_retention_policies_update on data_retention_policies for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy data_retention_policies_delete on data_retention_policies for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on data_retention_policies to cmcrm_app`.execute(
    db,
  );

  // A varredura de retenção precisa enumerar as políticas de TODAS as organizações antes de
  // saber em quais entrar — mesmo idioma `withScheduler()` já usado por `runSlaSweep`
  // (migration 0005 para `organizations`), com o mesmo recorte: só leitura.
  await sql`create policy data_retention_policies_select_scheduler on data_retention_policies for select using (current_setting('app.is_scheduler', true) = 'true')`.execute(
    db,
  );

  await db.schema
    .createTable("data_subject_requests")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("kind", "text", (c) => c.notNull())
    .addColumn("subject_type", "text", (c) => c.notNull())
    .addColumn("subject_id", "uuid")
    // Rótulo capturado NO MOMENTO do pedido: depois da anonimização não existe mais nome nem
    // e-mail para exibir, e um pedido de esquecimento sem identificação do que foi atendido
    // é inútil como prova de conformidade. Guarda só o suficiente para reconciliar.
    .addColumn("subject_label", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull().defaultTo("pendente"))
    .addColumn("requested_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("executed_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("executed_at", "timestamptz")
    .addColumn("notes", "text")
    .addColumn("result", "jsonb")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table data_subject_requests add constraint data_subject_requests_kind_check check (kind in ('acesso', 'esquecimento', 'portabilidade'))`.execute(
    db,
  );
  await sql`alter table data_subject_requests add constraint data_subject_requests_subject_check check (subject_type in ('pessoa', 'lead'))`.execute(
    db,
  );
  await sql`alter table data_subject_requests add constraint data_subject_requests_status_check check (status in ('pendente', 'concluido', 'rejeitado'))`.execute(
    db,
  );
  await sql`create index data_subject_requests_org_created_idx on data_subject_requests (organization_id, created_at desc)`.execute(
    db,
  );

  await sql`alter table data_subject_requests enable row level security`.execute(db);
  await sql`alter table data_subject_requests force row level security`.execute(db);
  await sql`create policy data_subject_requests_select on data_subject_requests for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy data_subject_requests_insert on data_subject_requests for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy data_subject_requests_update on data_subject_requests for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  // Sem policy de DELETE de propósito: um pedido de titular atendido é prova de conformidade
  // e não pode ser apagado pela aplicação (mesmo raciocínio de `audit_log`).
  await sql`grant select, insert, update on data_subject_requests to cmcrm_app`.execute(db);

  await db.schema.alterTable("people").addColumn("anonymized_at", "timestamptz").execute();
  await db.schema.alterTable("leads").addColumn("anonymized_at", "timestamptz").execute();

  // `notifications` nasceu (migration 0031) sem DELETE — expurgo por retenção precisa dele.
  await sql`create policy notifications_delete on notifications for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant delete on notifications to cmcrm_app`.execute(db);

  // --- role dedicada de retenção (só `audit_log`, só DELETE, só dentro do tenant) ---------
  await sql`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'cmcrm_retention') then
        create role cmcrm_retention nosuperuser nocreatedb nocreaterole nobypassrls login password null;
      end if;
    end
    $$
  `.execute(db);
  // Senha real vem de scripts/bootstrap-roles.ts (mesmo padrão de cmcrm_app/cmcrm_bootstrap
  // — ALTER ROLE ... PASSWORD nunca em código versionado).
  await sql`grant usage on schema public to cmcrm_retention`.execute(db);
  await sql`grant select, delete on audit_log to cmcrm_retention`.execute(db);
  await sql`create policy audit_log_retention_select on audit_log for select to cmcrm_retention using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy audit_log_retention_delete on audit_log for delete to cmcrm_retention using (organization_id = current_org_id())`.execute(
    db,
  );

  await sql`
    create trigger audit_data_retention_policies after insert or update or delete on data_retention_policies
    for each row execute function audit_log_capture()
  `.execute(db);
  await sql`
    create trigger audit_data_subject_requests after insert or update or delete on data_subject_requests
    for each row execute function audit_log_capture()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_data_subject_requests on data_subject_requests`.execute(
    db,
  );
  await sql`drop trigger if exists audit_data_retention_policies on data_retention_policies`.execute(
    db,
  );

  await sql`drop policy if exists audit_log_retention_delete on audit_log`.execute(db);
  await sql`drop policy if exists audit_log_retention_select on audit_log`.execute(db);
  await sql`revoke select, delete on audit_log from cmcrm_retention`.execute(db);
  await sql`revoke usage on schema public from cmcrm_retention`.execute(db);

  await sql`revoke delete on notifications from cmcrm_app`.execute(db);
  await sql`drop policy if exists notifications_delete on notifications`.execute(db);

  await db.schema.alterTable("leads").dropColumn("anonymized_at").execute();
  await db.schema.alterTable("people").dropColumn("anonymized_at").execute();

  await db.schema.dropTable("data_subject_requests").execute();
  await db.schema.dropTable("data_retention_policies").execute();
}
