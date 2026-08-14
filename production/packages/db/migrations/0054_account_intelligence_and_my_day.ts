import { Kysely, sql } from "kysely";

/**
 * Fase 6 do plano de produção (doc 14 §2 — escopos 1 e 2; decisões D14, D15, D16, D17).
 *
 * Cinco tabelas, todas nascidas do mesmo problema: a aba Inteligência e o Meu Dia hoje
 * recalculam tudo a cada request, não guardam NADA entre visitas, e a única memória que
 * existe é a linha de `ai_runs` da última execução do agente. Isso torna impossível cumprir
 * três exigências literais do §2: "abrir a conta lê cache = custo zero", "o que mudou desde
 * sua última visita" e "contas cujo health score caiu".
 *
 * --- (1) `account_intelligence_snapshots` — o cache que torna abrir a conta gratuito -------
 * O §2 pede UMA chamada estruturada com todas as seções, com cache invalidado por evento,
 * idade ou botão. Hoje o painel lê `ai_runs` da última execução: funciona como leitura, mas
 * não sabe dizer se está velho, não guarda seção nenhuma além do que o agente devolveu, e
 * não tem como responder "isto está desatualizado porque entrou comunicação nova".
 *
 * ⚠ **`watermark_at` é o que torna a invalidação por evento possível sem trigger nenhuma.**
 * É o instante do evento mais recente conhecido da conta (comunicação, mudança de etapa,
 * contato, oportunidade) NO MOMENTO da geração. Na leitura, o serviço recalcula o mesmo
 * relógio: se o de agora é maior, o cache está velho — e a tela sabe DIZER por quê. Duas
 * alternativas foram descartadas de propósito: trigger de invalidação (espalharia
 * conhecimento da inteligência de conta por metade das tabelas do produto) e TTL puro
 * (esconderia mudança real dentro da janela).
 *
 * ⚠ **Cache velho NÃO regenera sozinho.** Regenerar custa dinheiro real; D16 diz "IA sugere,
 * usuário confirma". A tela mostra o cache com o aviso de desatualizado e o botão. Uma linha
 * por empresa (`unique (organization_id, company_id)`), sempre sobrescrita — o histórico de
 * execuções continua em `ai_runs`, que é o trace técnico e já é exportado/retido.
 *
 * --- (2) `account_health_snapshots` — série diária por conta ------------------------------
 * Mesma forma de `pipeline_health_snapshots` (migration 0052) e pela mesma razão declarada
 * lá: guarda **contadores brutos**, nunca o veredito. O score 0-100 e a severidade são
 * calculados na LEITURA, por uma única função (`account-health.ts`), para o Meu Dia poder
 * dizer "caiu de 72 para 48" comparando dois dias com a MESMA regra. Se o veredito fosse
 * gravado, mudar a regra amanhã tornaria a série incomparável consigo mesma.
 *
 * ⚠ Nenhuma série tem passado: o primeiro ponto é o da primeira varredura (o §2 da Fase 6
 * registra isso como ajuste 3 vindo da Fase 5) — a tela DIZ isso em vez de fingir tendência.
 *
 * --- (3) `account_visits` — "o que mudou desde sua última visita" -------------------------
 * O digest é determinístico (o §2 exige), e para ser determinístico precisa de um marco: o
 * instante em que ESTE usuário viu ESTA conta pela última vez. Uma linha por (usuário,
 * empresa), atualizada na abertura da aba. Sem isso, "o que mudou" viraria "o que mudou nos
 * últimos 7 dias", que é outra pergunta e não responde a de ninguém.
 *
 * ⚠ Dado de uso por usuário: a policy é por organização (como todas), mas o SERVIÇO filtra
 * sempre por `user_id` do viewer autenticado — a visita de um vendedor não é dado de outro.
 *
 * --- (4) `user_ui_preferences` — blocos do Meu Dia ligados/desligados ---------------------
 * D17 pede "layout fixo com blocos que o usuário liga/desliga, preferência salva". Não
 * existia NADA de preferência de UI no produto (verificado: zero ocorrência de
 * preference/user_settings/ui_state em migrations, API e web). Tabela genérica por `scope`
 * (hoje só `meu_dia`) em vez de coluna em `users`: preferência de tela muda com a tela, e
 * fazer isso migrando `users` a cada bloco novo seria alterar a tabela mais crítica do
 * produto por causa de um checkbox.
 *
 * ⚠ `value` é jsonb validado no serviço, não no banco: o conjunto de blocos válidos é código
 * (muda junto com a tela), e um CHECK constraint com a lista de blocos exigiria migration a
 * cada bloco novo. O que o banco garante é uma linha por (usuário, escopo).
 *
 * --- (5) `daily_briefings` — 1 chamada de IA por dia por usuário --------------------------
 * O §2 pede "briefing do dia por IA: 3 linhas, 1 chamada/dia/usuário em cache". O unique
 * `(organization_id, user_id, briefing_date)` é o que garante o "1 por dia" no BANCO, não na
 * intenção do serviço: duas abas abertas ao mesmo tempo não podem virar duas chamadas pagas.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // === (1) cache real da inteligência de conta ================================================
  await db.schema
    .createTable("account_intelligence_snapshots")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("company_id", "uuid", (c) =>
      c.notNull().references("companies.id").onDelete("cascade"),
    )
    .addColumn("ai_run_id", "uuid", (c) => c.references("ai_runs.id").onDelete("set null"))
    .addColumn("sections", "jsonb", (c) => c.notNull())
    .addColumn("evidence", "text")
    .addColumn("confidence", sql`numeric(4,3)`)
    .addColumn("model", "text")
    .addColumn("cost_usd", sql`numeric(14,6)`, (c) => c.notNull().defaultTo(sql`0`))
    .addColumn("generated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("watermark_at", "timestamptz")
    .addColumn("generated_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`create unique index account_intelligence_snapshots_company_uidx on account_intelligence_snapshots (organization_id, company_id)`.execute(
    db,
  );
  await sql`alter table account_intelligence_snapshots enable row level security`.execute(db);
  await sql`alter table account_intelligence_snapshots force row level security`.execute(db);
  await sql`create policy account_intelligence_snapshots_select on account_intelligence_snapshots for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_intelligence_snapshots_insert on account_intelligence_snapshots for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_intelligence_snapshots_update on account_intelligence_snapshots for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_intelligence_snapshots_delete on account_intelligence_snapshots for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on account_intelligence_snapshots to cmcrm_app`.execute(
    db,
  );
  await sql`create trigger account_intelligence_snapshots_set_updated_at before update on account_intelligence_snapshots for each row execute function set_updated_at()`.execute(
    db,
  );

  // === (2) série diária de saúde por conta ====================================================
  await db.schema
    .createTable("account_health_snapshots")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("company_id", "uuid", (c) =>
      c.notNull().references("companies.id").onDelete("cascade"),
    )
    .addColumn("captured_on", "date", (c) => c.notNull())
    .addColumn("metrics", "jsonb", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`create unique index account_health_snapshots_company_day_uidx on account_health_snapshots (organization_id, company_id, captured_on)`.execute(
    db,
  );
  await sql`create index account_health_snapshots_org_day_idx on account_health_snapshots (organization_id, captured_on)`.execute(
    db,
  );
  await sql`alter table account_health_snapshots enable row level security`.execute(db);
  await sql`alter table account_health_snapshots force row level security`.execute(db);
  await sql`create policy account_health_snapshots_select on account_health_snapshots for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_health_snapshots_insert on account_health_snapshots for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_health_snapshots_update on account_health_snapshots for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on account_health_snapshots to cmcrm_app`.execute(db);
  await sql`create trigger account_health_snapshots_set_updated_at before update on account_health_snapshots for each row execute function set_updated_at()`.execute(
    db,
  );

  // === (3) marco de visita por usuário ========================================================
  await db.schema
    .createTable("account_visits")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("user_id", "uuid", (c) => c.notNull().references("users.id").onDelete("cascade"))
    .addColumn("company_id", "uuid", (c) =>
      c.notNull().references("companies.id").onDelete("cascade"),
    )
    .addColumn("last_viewed_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("previous_viewed_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`create unique index account_visits_user_company_uidx on account_visits (organization_id, user_id, company_id)`.execute(
    db,
  );
  await sql`alter table account_visits enable row level security`.execute(db);
  await sql`alter table account_visits force row level security`.execute(db);
  await sql`create policy account_visits_select on account_visits for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_visits_insert on account_visits for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy account_visits_update on account_visits for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on account_visits to cmcrm_app`.execute(db);
  await sql`create trigger account_visits_set_updated_at before update on account_visits for each row execute function set_updated_at()`.execute(
    db,
  );

  // === (4) preferência de UI por usuário ======================================================
  await db.schema
    .createTable("user_ui_preferences")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("user_id", "uuid", (c) => c.notNull().references("users.id").onDelete("cascade"))
    .addColumn("scope", "text", (c) => c.notNull())
    .addColumn("value", "jsonb", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`create unique index user_ui_preferences_user_scope_uidx on user_ui_preferences (organization_id, user_id, scope)`.execute(
    db,
  );
  await sql`alter table user_ui_preferences enable row level security`.execute(db);
  await sql`alter table user_ui_preferences force row level security`.execute(db);
  await sql`create policy user_ui_preferences_select on user_ui_preferences for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy user_ui_preferences_insert on user_ui_preferences for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy user_ui_preferences_update on user_ui_preferences for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on user_ui_preferences to cmcrm_app`.execute(db);
  await sql`create trigger user_ui_preferences_set_updated_at before update on user_ui_preferences for each row execute function set_updated_at()`.execute(
    db,
  );

  // === (5) briefing diário em cache ===========================================================
  await db.schema
    .createTable("daily_briefings")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("user_id", "uuid", (c) => c.notNull().references("users.id").onDelete("cascade"))
    .addColumn("briefing_date", "date", (c) => c.notNull())
    .addColumn("lines", "jsonb", (c) => c.notNull())
    .addColumn("ai_run_id", "uuid", (c) => c.references("ai_runs.id").onDelete("set null"))
    .addColumn("status", "text", (c) => c.notNull().defaultTo("concluido"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`create unique index daily_briefings_user_day_uidx on daily_briefings (organization_id, user_id, briefing_date)`.execute(
    db,
  );
  await sql`alter table daily_briefings enable row level security`.execute(db);
  await sql`alter table daily_briefings force row level security`.execute(db);
  await sql`create policy daily_briefings_select on daily_briefings for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy daily_briefings_insert on daily_briefings for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy daily_briefings_update on daily_briefings for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on daily_briefings to cmcrm_app`.execute(db);
  await sql`create trigger daily_briefings_set_updated_at before update on daily_briefings for each row execute function set_updated_at()`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("daily_briefings").execute();
  await db.schema.dropTable("user_ui_preferences").execute();
  await db.schema.dropTable("account_visits").execute();
  await db.schema.dropTable("account_health_snapshots").execute();
  await db.schema.dropTable("account_intelligence_snapshots").execute();
}
