import { Kysely, sql } from "kysely";

/**
 * `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md` Fase 11.1: sincronização real de
 * calendário (Google Calendar API + Microsoft Graph Calendar API), bidirecional. Decisões do
 * proprietário do produto (Fase 7.5, doc 12 §1.3 item 13): (1) entidade PRÓPRIA `calendar_events`,
 * separada de `meetings` — permite importar qualquer coisa da agenda externa (bloqueio de
 * agenda, evento pessoal, feriado), não só reunião de negócio real do CRM; (2) sincronização
 * BIDIRECIONAL; (3) terceiro provider "Google Calendar" standalone (empresa sem Google
 * Workspace/Microsoft 365), coexistindo nos dois níveis já usados pelo e-mail IMAP/SMTP da Fase
 * 12 (`integration_custom_email_connections`, migration 0017) — pessoal e organização.
 *
 * `integration_calendar_connections` é tabela própria (não uma linha em `integration_connections`)
 * pelo mesmo motivo do e-mail custom: escopo por `user_id` NULLABLE (null = organização,
 * preenchido = pessoal) não existe em `integration_connections` (uma linha por provider POR
 * ORGANIZAÇÃO, sem `user_id`) — mesmos dois índices únicos parciais e a mesma política de
 * scheduler já usados na migration 0017.
 *
 * `calendar_events.source = 'manual'` (evento criado no CMCRM sem provedor externo associado,
 * nunca sincronizado) coexiste com `'google'`/`'microsoft'` (evento sincronizado, ligado a
 * EXATAMENTE uma das duas conexões possíveis — `integration_connection_id` para o Google
 * Workspace/Microsoft 365 já existente, `calendar_connection_id` para o Google Calendar
 * standalone novo). Dedupe real por id externo do provedor (mesmo padrão de
 * `external_message_id`/`wa_message_id`), um índice único parcial por tipo de conexão (não dá
 * para ter as duas FKs no mesmo índice porque só uma delas é não-nula por linha).
 *
 * `calendar_sync_cursor`/`calendar_last_synced_at` novos em `integration_connections` (ALTER,
 * não nova tabela — mesma linha já existente por provider) guardam o cursor de sincronização
 * incremental real: `nextSyncToken` do Google (`events.list`, ADR 0008 real de paginação) ou
 * `@odata.deltaLink` do Microsoft Graph (`/me/events/delta`) — a MESMA técnica que os
 * comentários de `infra/temporal/src/activities.ts` (Fase 7) já apontavam como "PENDENTE de
 * execução real", agora implementada. Incremental (não um re-list ingênuo da janela) é o que
 * torna exclusão no provedor detectável (Google devolve `status: cancelled`, Graph devolve
 * `@removed` no delta) sem re-varrer tudo a cada poll.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table integration_connections add column calendar_sync_cursor text`.execute(db);
  await sql`alter table integration_connections add column calendar_last_synced_at timestamptz`.execute(
    db,
  );

  await db.schema
    .createTable("integration_calendar_connections")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // null = conexão compartilhada da organização; preenchido = conexão pessoal deste usuário.
    .addColumn("user_id", "uuid", (c) => c.references("users.id").onDelete("cascade"))
    .addColumn("account_email", "text")
    .addColumn("access_token_encrypted", "text")
    .addColumn("refresh_token_encrypted", "text")
    .addColumn("token_expires_at", "timestamptz")
    // Token opaco de uso único do callback OAuth (rota pública) — mesmo mecanismo de
    // `integration_connections.oauth_state` (migration 0009), tabela própria porque o callback
    // precisa distinguir "isto é o fluxo de e-mail/Workspace" de "isto é o Google Calendar
    // standalone" antes de saber em qual tabela gravar o resultado.
    .addColumn("oauth_state", "text")
    .addColumn("connected_by_user_id", "uuid", (c) => c.references("users.id"))
    // 'desconectado' | 'conectando' | 'conectado' | 'erro' — mesmo vocabulário de integration_connections.
    .addColumn("status", "text", (c) => c.notNull().defaultTo("desconectado"))
    .addColumn("error_message", "text")
    .addColumn("sync_cursor", "text")
    .addColumn("last_synced_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("integration_calendar_org_shared_idx")
    .on("integration_calendar_connections")
    .column("organization_id")
    .unique()
    .where(sql.ref("user_id"), "is", null)
    .execute();
  await db.schema
    .createIndex("integration_calendar_org_user_idx")
    .on("integration_calendar_connections")
    .columns(["organization_id", "user_id"])
    .unique()
    .where("user_id", "is not", null)
    .execute();

  await sql`
    create trigger integration_calendar_connections_set_updated_at
    before update on integration_calendar_connections
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table integration_calendar_connections enable row level security`.execute(db);
  await sql`alter table integration_calendar_connections force row level security`.execute(db);
  await sql`create policy integration_calendar_connections_select on integration_calendar_connections for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy integration_calendar_connections_insert on integration_calendar_connections for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`
    create policy integration_calendar_connections_update on integration_calendar_connections for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`create policy integration_calendar_connections_delete on integration_calendar_connections for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on integration_calendar_connections to cmcrm_app`.execute(
    db,
  );

  // Worker de polling precisa enumerar TODAS as conexões de TODAS as organizações antes de
  // entrar no tenant de cada uma — mesmo mecanismo de `integration_custom_email_connections`
  // (migration 0017) e do SLA sweep.
  await sql`
    create policy integration_calendar_connections_select_scheduler on integration_calendar_connections for select
    using (current_setting('app.is_scheduler', true) = 'true')
  `.execute(db);

  await db.schema
    .createTable("calendar_events")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // De quem é o calendário — o usuário que criou o evento manual, ou o usuário dono da conexão
    // que sincronizou o evento (conexão pessoal standalone) ou o usuário que conectou a conexão
    // compartilhada da organização (Google Workspace/Microsoft 365, um único calendário
    // representando a organização inteira — recorte real registrado no doc 12 §6, delegação de
    // calendário por membro do Workspace fica fora do escopo desta fase).
    .addColumn("owner_user_id", "uuid", (c) =>
      c.notNull().references("users.id").onDelete("cascade"),
    )
    // 'manual' | 'google' | 'microsoft'.
    .addColumn("source", "text", (c) => c.notNull())
    .addColumn("integration_connection_id", "uuid", (c) =>
      c.references("integration_connections.id").onDelete("cascade"),
    )
    .addColumn("calendar_connection_id", "uuid", (c) =>
      c.references("integration_calendar_connections.id").onDelete("cascade"),
    )
    .addColumn("external_id", "text")
    // `updated`/`lastModifiedDateTime` do provedor — comparado no poll para decidir se o
    // registro local está desatualizado (ver nota de conflito de edição na Fase 11.1, doc 12 §6).
    .addColumn("external_updated_at", "timestamptz")
    .addColumn("title", "text", (c) => c.notNull())
    .addColumn("description", "text")
    .addColumn("location", "text")
    .addColumn("starts_at", "timestamptz", (c) => c.notNull())
    .addColumn("ends_at", "timestamptz", (c) => c.notNull())
    .addColumn("all_day", "boolean", (c) => c.notNull().defaultTo(false))
    // IANA (ex. "America/Sao_Paulo") — diferente de `meetings.scheduled_at` (UTC puro, doc 12
    // achado registrado em `meetings.service.ts`: fuso da organização "ainda não aplicado"),
    // aqui o fuso é obrigatório porque o Google/Microsoft exigem `timeZone` para escrever um
    // evento de volta corretamente (senão o horário desloca 1x por DST na próxima edição).
    .addColumn("timezone", "text", (c) => c.notNull())
    // 'confirmado' | 'cancelado' — espelha o status real do provedor (Google 'cancelled',
    // Microsoft `@removed`) quando sincronizado; eventos manuais só usam 'confirmado'/'cancelado'
    // por exclusão local direta (DELETE), nunca fica 'cancelado' sozinho sem ação do usuário.
    .addColumn("status", "text", (c) => c.notNull().defaultTo("confirmado"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    alter table calendar_events add constraint calendar_events_source_check
    check (source in ('manual', 'google', 'microsoft'))
  `.execute(db);
  await sql`
    alter table calendar_events add constraint calendar_events_manual_no_connection_check
    check ((source = 'manual') = (integration_connection_id is null and calendar_connection_id is null))
  `.execute(db);
  await sql`
    alter table calendar_events add constraint calendar_events_single_connection_check
    check (not (integration_connection_id is not null and calendar_connection_id is not null))
  `.execute(db);

  await db.schema
    .createIndex("calendar_events_integration_connection_external_idx")
    .on("calendar_events")
    .columns(["integration_connection_id", "external_id"])
    .unique()
    .where("integration_connection_id", "is not", null)
    .execute();
  await db.schema
    .createIndex("calendar_events_calendar_connection_external_idx")
    .on("calendar_events")
    .columns(["calendar_connection_id", "external_id"])
    .unique()
    .where("calendar_connection_id", "is not", null)
    .execute();
  await db.schema
    .createIndex("calendar_events_org_starts_at_idx")
    .on("calendar_events")
    .columns(["organization_id", "starts_at"])
    .execute();
  await db.schema
    .createIndex("calendar_events_owner_idx")
    .on("calendar_events")
    .column("owner_user_id")
    .execute();

  await sql`
    create trigger calendar_events_set_updated_at
    before update on calendar_events
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table calendar_events enable row level security`.execute(db);
  await sql`alter table calendar_events force row level security`.execute(db);
  await sql`create policy calendar_events_select on calendar_events for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy calendar_events_insert on calendar_events for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`
    create policy calendar_events_update on calendar_events for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`create policy calendar_events_delete on calendar_events for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on calendar_events to cmcrm_app`.execute(db);
  // Sem política de scheduler aqui: diferente de `integration_calendar_connections` (que
  // precisa ser ENUMERADA cross-tenant antes de saber em qual organização entrar), toda leitura
  // e escrita real de `calendar_events` pelo poll acontece DEPOIS de já ter entrado no tenant
  // via `withTenant()` (mesmo desenho de `runImapPoll`/`communications`) — as 4 políticas de
  // tenant acima já cobrem o caso.
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("calendar_events").execute();
  await sql`drop policy if exists integration_calendar_connections_select_scheduler on integration_calendar_connections`.execute(
    db,
  );
  await db.schema.dropTable("integration_calendar_connections").execute();
  await sql`alter table integration_connections drop column if exists calendar_sync_cursor`.execute(
    db,
  );
  await sql`alter table integration_connections drop column if exists calendar_last_synced_at`.execute(
    db,
  );
}
