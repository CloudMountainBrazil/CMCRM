import { sql, type Kysely } from "kysely";

/**
 * Fase 7 (doc 10 §3): módulo `integrations` (parcial — conectores de e-mail/agenda), dono das
 * próprias tabelas (doc 10 §2 item 3). ADRs reaproveitados: 0008 (Google Workspace), 0009
 * (Microsoft 365) — arquitetura fechada nos dois, credencial real ainda não provisionada em
 * nenhum lugar do ecossistema (reconfirmado nesta fase: `cmcrm-dev-01`/`home-comercial-01`/
 * `saasmanager-01`, mesmo protocolo de checagem das Fases 5/6).
 *
 * `integration_connections`: uma linha por (organization_id, provider) — BYO por tenant, mesmo
 * modelo do WhatsApp (Fase 5, `organizations.whatsapp_phone_number_id`), agora numa tabela
 * própria porque, diferente do WhatsApp, cada provider carrega tokens OAuth (access/refresh)
 * que precisam de criptografia em repouso (ADR 0008 §6, motor de decisão já fechado para
 * conteúdo de e-mail — aplicado aqui à camada de credencial, mesmo raciocínio: nunca texto
 * plano). `oauth_state` é o mecanismo real de correlação do callback OAuth (rota pública, sem
 * `JwtAuthGuard` possível — o browser é redirecionado pelo Google/Microsoft sem levar nosso
 * Bearer token) com a organização que iniciou o fluxo — token opaco de uso único, limpo após o
 * callback consumir.
 *
 * `integration_watches`: uma linha por (connection_id, resource) — Gmail e Calendar do Google
 * usam mecanismos de notificação estruturalmente diferentes entre si (ADR 0008 §7), e o Graph
 * da Microsoft usa um terceiro mecanismo unificado mas com particularidades próprias (ADR 0009
 * §7); por isso o recurso (`gmail` | `google_calendar` | `graph_mail` | `graph_calendar`) é uma
 * dimensão própria, não uma coluna a mais em `integration_connections`. `external_resource_id`
 * é o identificador que o PROVEDOR usa para nos notificar de volta (Graph manda
 * `subscriptionId` no payload; o Gmail Pub/Sub não manda identificador algum, só
 * `emailAddress` — resolvido via `integration_connections.account_email`, não por esta coluna).
 *
 * Ambas as tabelas nascem com GRANT completo (select/insert/update/delete) desde a criação —
 * mesma disciplina da Fase 6 (tabela nova, sem o gap de "primeiro UPDATE sem grant revisado"
 * já visto nas Fases 1/5). Duas políticas RLS adicionais "_select_scheduler" (mesmo idioma
 * `app.is_scheduler` já provado na Fase 3/5, `packages/db/src/tenant-context.ts`,
 * `withScheduler()`) permitem ao webhook (Pub/Sub do Google, notification do Graph) resolver
 * a organização ANTES de existir tenant de sessão — mesmo mecanismo real já usado pelo webhook
 * do WhatsApp (`organizations_select_scheduler`, Fase 3, reaproveitado na Fase 5).
 *
 * `communications`/`communication_messages` (Fase 5) ganham as colunas que faltam para um
 * canal 'email' real (doc 10 §4: "Fase 7 depende de 5 — e-mail alimenta a mesma fila de
 * Communications"): `channel` já era um `text` livre sem constraint de enum (aceita 'email'
 * sem migration), mas `contact_phone` era `not null` (só fazia sentido para WhatsApp) e não
 * havia coluna para e-mail do contato nem para o id de thread do provedor (`threadId` do
 * Gmail, `conversationId` do Graph) — sem isso, duas mensagens do mesmo thread de e-mail não
 * teriam como ser agrupadas na mesma `communications` real.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- integration_connections --------------------------------------------------------------
  await db.schema
    .createTable("integration_connections")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // 'google' | 'microsoft'.
    .addColumn("provider", "text", (c) => c.notNull())
    // 'desconectado' | 'conectando' | 'conectado' | 'erro'.
    .addColumn("status", "text", (c) => c.notNull().defaultTo("desconectado"))
    .addColumn("account_email", "text")
    // Só preenchido para o provider 'microsoft' (Entra ID exige tenant no próprio authority,
    // ADR 0009 §4.1 — diferente do Google, que tem um authority único e fixo).
    .addColumn("ms_tenant_id", "text")
    .addColumn("access_token_encrypted", "text")
    .addColumn("refresh_token_encrypted", "text")
    .addColumn("token_expires_at", "timestamptz")
    .addColumn("oauth_state", "text")
    .addColumn("error_message", "text")
    .addColumn("connected_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("integration_connections_org_provider_idx")
    .on("integration_connections")
    .columns(["organization_id", "provider"])
    .unique()
    .execute();
  await db.schema
    .createIndex("integration_connections_provider_email_idx")
    .on("integration_connections")
    .columns(["provider", "account_email"])
    .unique()
    .where("account_email", "is not", null)
    .execute();
  await db.schema
    .createIndex("integration_connections_oauth_state_idx")
    .on("integration_connections")
    .column("oauth_state")
    .unique()
    .where("oauth_state", "is not", null)
    .execute();

  await sql`create trigger integration_connections_set_updated_at before update on integration_connections for each row execute function set_updated_at()`.execute(
    db,
  );
  await sql`alter table integration_connections enable row level security`.execute(db);
  await sql`alter table integration_connections force row level security`.execute(db);
  await sql`create policy integration_connections_select on integration_connections for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_connections_insert on integration_connections for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_connections_update on integration_connections for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_connections_delete on integration_connections for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on integration_connections to cmcrm_app`.execute(
    db,
  );

  // Webhook (Pub/Sub do Google) precisa resolver a organização por `account_email` ANTES de
  // existir tenant de sessão — mesmo mecanismo real já usado pelo webhook do WhatsApp
  // (`organizations_select_scheduler`, Fase 3/5).
  await sql`
    create policy integration_connections_select_scheduler on integration_connections for select
    using (current_setting('app.is_scheduler', true) = 'true')
  `.execute(db);

  // --- integration_watches -------------------------------------------------------------------
  await db.schema
    .createTable("integration_watches")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("connection_id", "uuid", (c) =>
      c.notNull().references("integration_connections.id").onDelete("cascade"),
    )
    // 'gmail' | 'google_calendar' | 'graph_mail' | 'graph_calendar'.
    .addColumn("resource", "text", (c) => c.notNull())
    // Gmail (`users.watch`) não devolve isto (só `historyId`/`expiration`) — fica null para
    // 'gmail'. Calendar do Google devolve um `channel id`. Graph devolve `subscription.id`,
    // única chave real pela qual o Graph identifica a assinatura de volta na notificação.
    .addColumn("external_resource_id", "text")
    // Segredo compartilhado (channelToken do Calendar / clientState do Graph) — criptografado
    // em repouso pelo mesmo motivo dos tokens OAuth. Não existe para 'gmail' (autenticado por
    // JWT OIDC assinado pelo Google, não por segredo compartilhado — ADR 0008 §7).
    .addColumn("client_state_encrypted", "text")
    .addColumn("watch_expires_at", "timestamptz")
    .addColumn("last_renewed_at", "timestamptz")
    .addColumn("last_renewal_error", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("integration_watches_connection_resource_idx")
    .on("integration_watches")
    .columns(["connection_id", "resource"])
    .unique()
    .execute();
  await db.schema
    .createIndex("integration_watches_external_resource_idx")
    .on("integration_watches")
    .column("external_resource_id")
    .unique()
    .where("external_resource_id", "is not", null)
    .execute();

  await sql`create trigger integration_watches_set_updated_at before update on integration_watches for each row execute function set_updated_at()`.execute(
    db,
  );
  await sql`alter table integration_watches enable row level security`.execute(db);
  await sql`alter table integration_watches force row level security`.execute(db);
  await sql`create policy integration_watches_select on integration_watches for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_watches_insert on integration_watches for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_watches_update on integration_watches for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_watches_delete on integration_watches for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on integration_watches to cmcrm_app`.execute(db);

  // Webhook (notification do Graph) precisa resolver a organização por `subscriptionId`
  // (`external_resource_id`) ANTES de existir tenant de sessão.
  await sql`
    create policy integration_watches_select_scheduler on integration_watches for select
    using (current_setting('app.is_scheduler', true) = 'true')
  `.execute(db);

  // --- communications: suporte real a canal 'email' (doc 10 §4, "Fase 7 depende de 5") ------
  await db.schema
    .alterTable("communications")
    .alterColumn("contact_phone", (c) => c.dropNotNull())
    .execute();
  await db.schema
    .alterTable("communications")
    .addColumn("contact_email", "text")
    .addColumn("external_thread_id", "text")
    .execute();
  await db.schema
    .createIndex("communications_org_external_thread_idx")
    .on("communications")
    .columns(["organization_id", "external_thread_id"])
    .execute();

  await db.schema
    .alterTable("communication_messages")
    .addColumn("external_message_id", "text")
    .execute();
  await db.schema
    .createIndex("communication_messages_external_message_id_idx")
    .on("communication_messages")
    .column("external_message_id")
    .unique()
    .where("external_message_id", "is not", null)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex("communication_messages_external_message_id_idx").execute();
  await db.schema.alterTable("communication_messages").dropColumn("external_message_id").execute();
  await db.schema.dropIndex("communications_org_external_thread_idx").execute();
  await db.schema
    .alterTable("communications")
    .dropColumn("contact_email")
    .dropColumn("external_thread_id")
    .execute();
  await db.schema
    .alterTable("communications")
    .alterColumn("contact_phone", (c) => c.setNotNull())
    .execute();

  await sql`drop policy if exists integration_watches_select_scheduler on integration_watches`.execute(
    db,
  );
  await db.schema.dropTable("integration_watches").execute();
  await sql`drop policy if exists integration_connections_select_scheduler on integration_connections`.execute(
    db,
  );
  await db.schema.dropTable("integration_connections").execute();
}
