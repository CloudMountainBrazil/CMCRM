import { Kysely, sql } from "kysely";

/**
 * `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md` Fase 12: terceiro provider de e-mail
 * (IMAP/SMTP configurado manualmente), ao lado de `google`/`microsoft` (`integration_connections`,
 * migration 0009) — para empresas/usuários que não usam nenhum dos dois. Decisão do
 * proprietário do produto (confirmada na sessão que abriu esta fase): suporta AMBOS os
 * escopos, coexistindo — uma conexão compartilhada da organização inteira (mesmo padrão de
 * Google/Microsoft) E conexões pessoais, uma por usuário (`fernanda@...` conecta sua própria
 * caixa, independente da conexão da organização).
 *
 * Tabela própria (não uma linha a mais em `integration_connections`) porque as colunas são
 * estruturalmente diferentes — `integration_connections` é 100% moldada para OAuth
 * (access/refresh token, oauth_state, ms_tenant_id), nenhuma dessas colunas serve para
 * host/porta IMAP/SMTP + usuário/senha. `password_encrypted` reaproveita o mesmo mecanismo de
 * `shared/token-crypto.ts` (AES-256-GCM, `INTEGRATIONS_TOKEN_ENCRYPTION_KEY`) já usado pelos
 * tokens OAuth — nenhuma cripto nova.
 *
 * Escopo por `user_id` NULLABLE: null = conexão da organização (visível/gerenciável só por
 * `org_admin` em Administração > Integrações, mesmo guard de Google/Microsoft); preenchido =
 * conexão pessoal (gerenciável só pelo próprio usuário, nova tela "Minha conta"). Dois índices
 * únicos parciais garantem no máximo 1 linha de cada tipo por escopo — não é um único índice
 * `(organization_id, user_id)` porque `user_id` null teria que colidir consigo mesmo (Postgres
 * trata `NULL <> NULL`, então um índice único comum já permitiria N linhas com `user_id null`
 * — por isso o índice parcial dedicado para esse caso).
 *
 * Achado real confirmado antes desta migration (Fase 12, investigação de arquitetura): a
 * ingestão de mensagem inbound (Google/Microsoft → `communications`) NUNCA foi implementada de
 * verdade em nenhum provider existente (`ingestGoogleNotificationActivity`/
 * `ingestMicrosoftNotificationActivity`, `infra/temporal/src/activities.ts`, só fazem refresh
 * de token) — as colunas `communications.contact_email`/`external_thread_id` e
 * `communication_messages.external_message_id` já existem desde a migration 0009 (provisionadas
 * "para quando isso fosse implementado"), reaproveitadas aqui sem migration nova.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("integration_custom_email_connections")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // null = conexão compartilhada da organização; preenchido = conexão pessoal deste usuário.
    .addColumn("user_id", "uuid", (c) => c.references("users.id").onDelete("cascade"))
    .addColumn("imap_host", "text", (c) => c.notNull())
    .addColumn("imap_port", "integer", (c) => c.notNull())
    .addColumn("imap_use_tls", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("smtp_host", "text", (c) => c.notNull())
    .addColumn("smtp_port", "integer", (c) => c.notNull())
    .addColumn("smtp_use_tls", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("username", "text", (c) => c.notNull())
    .addColumn("password_encrypted", "text", (c) => c.notNull())
    // 'desconectado' | 'conectando' | 'conectado' | 'erro' — mesmo vocabulário de integration_connections.
    .addColumn("status", "text", (c) => c.notNull().defaultTo("desconectado"))
    .addColumn("error_message", "text")
    .addColumn("last_synced_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("integration_custom_email_org_shared_idx")
    .on("integration_custom_email_connections")
    .column("organization_id")
    .unique()
    .where(sql.ref("user_id"), "is", null)
    .execute();
  await db.schema
    .createIndex("integration_custom_email_org_user_idx")
    .on("integration_custom_email_connections")
    .columns(["organization_id", "user_id"])
    .unique()
    .where("user_id", "is not", null)
    .execute();

  await sql`
    create trigger integration_custom_email_connections_set_updated_at
    before update on integration_custom_email_connections
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table integration_custom_email_connections enable row level security`.execute(db);
  await sql`alter table integration_custom_email_connections force row level security`.execute(db);
  await sql`create policy integration_custom_email_select on integration_custom_email_connections for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_custom_email_insert on integration_custom_email_connections for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`
    create policy integration_custom_email_update on integration_custom_email_connections for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`create policy integration_custom_email_delete on integration_custom_email_connections for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on integration_custom_email_connections to cmcrm_app`.execute(
    db,
  );

  // Worker de polling (Temporal, mesmo idioma `app.is_scheduler` de `withScheduler()`,
  // `packages/db/src/tenant-context.ts`) precisa enumerar TODAS as conexões de TODAS as
  // organizações antes de entrar no tenant de cada uma — mesmo mecanismo já usado por
  // `integration_connections_select_scheduler` (migration 0009) e pelo SLA sweep (Fase 5).
  await sql`
    create policy integration_custom_email_select_scheduler on integration_custom_email_connections for select
    using (current_setting('app.is_scheduler', true) = 'true')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists integration_custom_email_select_scheduler on integration_custom_email_connections`.execute(
    db,
  );
  await db.schema.dropTable("integration_custom_email_connections").execute();
}
