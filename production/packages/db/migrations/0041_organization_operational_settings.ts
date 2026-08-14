import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 / auditoria A3-A10) — tira da variável de
 * ambiente e do código o que um administrador deveria configurar.
 *
 * Cada coluna aqui corresponde a um achado nominal da auditoria, e todas nascem com **o valor
 * que o sistema já praticava**. Nenhuma organização existente muda de comportamento ao rodar
 * esta migration — é a condição para ela ser segura numa base com 1670 organizações.
 *
 * 1. **SLA por organização** (A3, o mais grave). Hoje `infra/temporal/src/activities.ts:44-45`
 *    lê `SLA_REASSIGN_THRESHOLD_DAYS`/`SLA_ALERT_THRESHOLD_DAYS` do processo e aplica o MESMO
 *    número no laço que percorre todas as organizações. Uma instalação multi-tenant com um
 *    único limite de SLA para todos os clientes não é configuração — é acidente. Defaults
 *    14/7 idênticos aos do `??` de hoje.
 *
 * 2. **Horário comercial e feriados** (A4). O SLA conta dias corridos: uma oportunidade que
 *    para numa sexta vence com o mesmo peso de uma que parou numa segunda, e o Natal conta
 *    como dia útil. `business_hours` é jsonb porque a forma natural do dado é um mapa por dia
 *    da semana (`{"1": {"start": "09:00", "end": "18:00"}, ...}`, ISO: 1=segunda … 7=domingo);
 *    dia ausente = não é dia útil. `business_days_only` nasce **false** — ligá-lo por default
 *    mudaria em silêncio o vencimento de todo SLA em curso de toda organização.
 *    Feriados vão em tabela própria (`organization_holidays`): são linhas, com data e nome,
 *    editáveis uma a uma e recorrentes ou não.
 *
 * 3. **Limite de upload** (A6). Hoje `10 * 1024 * 1024` cravado em `apps/api/src/main.ts:105`.
 *    Decisão do dono do produto (12/08/2026, confirmada nesta fase): **padrão 25MB,
 *    configurável por organização, com teto de instalação**. O teto continua sendo defesa de
 *    borda no registro do `@fastify/multipart` (um valor por processo, não dá para variar por
 *    request antes de conhecer o tenant) — a coluna é o limite de NEGÓCIO, verificado depois
 *    de resolver a organização, e a API recusa configurar acima do teto do processo.
 *    ⚠ Governa também o OCR de CNPJ, que desde a Fase 2 grava o arquivo no storage do tenant
 *    antes de processar no Temporal (doc 14 §2 Fase 3, ajuste do passo 6).
 *
 * 4. **Idioma** (A7). `timezone` e `currency` já existem desde a migration 0003 (linhas 29-30)
 *    e nunca tiveram tela nem endpoint; `locale` faltava por completo. As três passam a ser
 *    editáveis nesta fase — a coluna nova é só `locale`.
 *
 * 5. **Rate limit global de API** (A10, hoje inexistente). Só havia dois guards ad-hoc
 *    (`cnpj-enrichment/simple-rate-limit.guard.ts` e `copilot/copilot-rate-limit.guard.ts`).
 *    O limite global é da INSTALAÇÃO, não do tenant (um tenant não deve poder afrouxar a
 *    própria cota), então NÃO entra em `organizations` — vive em `platform_settings`, tabela
 *    de linha única sem `organization_id`, no mesmo espírito de `job_runs` (migration 0032).
 *
 * §4.3 item 7 registra que o rate limit global "que faltava para conter o abuso da exportação
 * síncrona" está no escopo desta fase — é este.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("organizations")
    // A3 — SLA por organização. Defaults = os do `??` de activities.ts:44-45.
    .addColumn("sla_reassign_threshold_days", "integer", (c) => c.notNull().defaultTo(14))
    .addColumn("sla_alert_threshold_days", "integer", (c) => c.notNull().defaultTo(7))
    // A4 — horário comercial. Nasce com 9h-18h de segunda a sexta, mas DESLIGADO
    // (`business_days_only = false`), então o SLA segue contando dias corridos até o
    // administrador optar por mudar. Ligar por default alteraria SLA em curso.
    .addColumn("business_hours", "jsonb", (c) =>
      c
        .notNull()
        .defaultTo(
          sql`'{"1":{"start":"09:00","end":"18:00"},"2":{"start":"09:00","end":"18:00"},"3":{"start":"09:00","end":"18:00"},"4":{"start":"09:00","end":"18:00"},"5":{"start":"09:00","end":"18:00"}}'::jsonb`,
        ),
    )
    .addColumn("business_days_only", "boolean", (c) => c.notNull().defaultTo(false))
    // A6 — limite de upload de negócio. 25MB (decisão do dono, 12/08/2026).
    .addColumn("upload_max_bytes", "integer", (c) => c.notNull().defaultTo(25 * 1024 * 1024))
    // A7 — idioma. `timezone`/`currency` já existiam (0003); só `locale` é nova.
    .addColumn("locale", "text", (c) => c.notNull().defaultTo("pt-BR"))
    .execute();

  await sql`
    alter table organizations
      add constraint organizations_sla_reassign_positive check (sla_reassign_threshold_days > 0),
      add constraint organizations_sla_alert_positive check (sla_alert_threshold_days > 0),
      add constraint organizations_upload_max_bytes_positive check (upload_max_bytes > 0)
  `.execute(db);

  // --- feriados por organização (A4) -------------------------------------------------------
  await db.schema
    .createTable("organization_holidays")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("holiday_date", "date", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    // Feriado que cai no mesmo dia/mês todo ano (Natal, Tiradentes). Quando true, o ano de
    // `holiday_date` é ignorado na comparação — evita cadastrar 2026, 2027, 2028…
    // Móveis (Carnaval, Corpus Christi) ficam como false, um por ano, porque a data muda.
    .addColumn("recurring_yearly", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("organization_holidays_org_date_key", ["organization_id", "holiday_date"])
    .execute();

  await db.schema
    .createIndex("organization_holidays_org_date_idx")
    .on("organization_holidays")
    .columns(["organization_id", "holiday_date"])
    .execute();

  await sql`alter table organization_holidays enable row level security`.execute(db);
  await sql`alter table organization_holidays force row level security`.execute(db);
  await sql`create policy organization_holidays_select on organization_holidays for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy organization_holidays_insert on organization_holidays for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy organization_holidays_update on organization_holidays for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy organization_holidays_delete on organization_holidays for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on organization_holidays to cmcrm_app`.execute(db);
  await sql`
    create trigger organization_holidays_audit
      after insert or update or delete on organization_holidays
      for each row execute function audit_log_capture()
  `.execute(db);

  /**
   * O worker do Temporal precisa ler o horário comercial e os feriados de CADA organização
   * dentro do laço de varredura de SLA. Ele já roda com a role `cmcrm_app` e define
   * `app.current_org_id` por organização — a policy acima cobre isso sem GRANT extra.
   */

  // --- rate limit global da instalação (A10) -----------------------------------------------
  await db.schema
    .createTable("platform_settings")
    // Linha única. A PK fixa é o que garante isso sem depender de disciplina de aplicação:
    // qualquer INSERT de uma segunda linha viola a constraint.
    .addColumn("id", "boolean", (c) => c.primaryKey().defaultTo(true))
    .addColumn("rate_limit_enabled", "boolean", (c) => c.notNull().defaultTo(true))
    // Janela e teto por identidade (usuário autenticado quando há sessão, IP quando não há).
    .addColumn("rate_limit_window_seconds", "integer", (c) => c.notNull().defaultTo(60))
    .addColumn("rate_limit_max_requests", "integer", (c) => c.notNull().defaultTo(600))
    // Teto separado e muito mais apertado para rotas caras — a exportação de tenant do §4.3
    // item 7 é síncrona e carrega tudo em memória; alguns pedidos simultâneos derrubam o
    // processo. Até ela virar job assíncrono, o rate limit é a contenção real.
    .addColumn("rate_limit_heavy_max_requests", "integer", (c) => c.notNull().defaultTo(5))
    .addColumn("rate_limit_heavy_window_seconds", "integer", (c) => c.notNull().defaultTo(300))
    // Teto de instalação para `organizations.upload_max_bytes`. É o valor com que o
    // `@fastify/multipart` é registrado; a API recusa configurar uma organização acima disto.
    .addColumn("upload_max_bytes_ceiling", "integer", (c) =>
      c.notNull().defaultTo(25 * 1024 * 1024),
    )
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addCheckConstraint("platform_settings_single_row", sql`id = true`)
    .execute();

  await sql`insert into platform_settings (id) values (true)`.execute(db);

  await sql`
    create trigger platform_settings_set_updated_at
      before update on platform_settings
      for each row execute function set_updated_at()
  `.execute(db);

  /**
   * Sem RLS: a tabela não tem `organization_id` e é deliberadamente da instalação (mesma
   * classe de `job_runs`, migration 0032). A proteção é de aplicação — só o
   * `PlatformOperationsGuard`/`OrgAdminGuard` da rota de operações de plataforma escreve — e
   * o GRANT abaixo dá leitura a todo mundo porque o guard de rate limit precisa ler a
   * configuração em CADA request, inclusive antes de haver sessão.
   */
  await sql`grant select on platform_settings to cmcrm_app`.execute(db);
  await sql`grant update on platform_settings to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("platform_settings").execute();
  await sql`drop trigger if exists organization_holidays_audit on organization_holidays`.execute(
    db,
  );
  await db.schema.dropTable("organization_holidays").execute();
  await sql`
    alter table organizations
      drop constraint if exists organizations_sla_reassign_positive,
      drop constraint if exists organizations_sla_alert_positive,
      drop constraint if exists organizations_upload_max_bytes_positive
  `.execute(db);
  await db.schema
    .alterTable("organizations")
    .dropColumn("locale")
    .dropColumn("upload_max_bytes")
    .dropColumn("business_days_only")
    .dropColumn("business_hours")
    .dropColumn("sla_alert_threshold_days")
    .dropColumn("sla_reassign_threshold_days")
    .execute();
}
