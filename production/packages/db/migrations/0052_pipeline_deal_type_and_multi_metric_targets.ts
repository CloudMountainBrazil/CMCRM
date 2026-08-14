import { Kysely, sql } from "kysely";

/**
 * Fase 5 do plano de produção (doc 14 §2 — escopos 2, 4 e 5; decisões D19, D22, D23).
 *
 * Três mudanças independentes, unidas porque as três são o schema que a Fase 5 precisa antes
 * de qualquer serviço novo.
 *
 * --- (1) Tipo de negócio: `pipelines.deal_type` + `opportunities.deal_type` ------------------
 * O multi-pipeline existe no banco desde a migration 0005 e é **inútil** na prática: o próprio
 * comentário de `PipelinesService` admite que "criar um pipeline novo não muda o Kanban até ele
 * ser marcado como padrão", porque `OpportunitiesService.resolveDefaultPipelineAndStage()`
 * procura `is_default = true` e nada mais. Um pipeline de renovação criado pelo admin nunca
 * recebe uma oportunidade.
 *
 * O que falta não é tabela, é **critério de roteamento**. `deal_type` é esse critério, nos dois
 * lados: o pipeline declara qual tipo de negócio ele atende, a oportunidade declara qual tipo
 * ela é, e o roteamento passa a ser a junção dos dois em vez de "o padrão sempre".
 *
 * ⚠ **Enum de código, deliberadamente NÃO taxonomia.** A Fase 4 estabeleceu
 * `PeopleService.assertTaxonomyTerm` como padrão para lista de escolha (§4.3 item 26), e a
 * Fase 5 foi instruída a "decidir de propósito". A decisão aqui é **não** usar taxonomia, por
 * uma razão concreta registrada na própria Fase 4 (§4.3 item 31): desativar um termo de
 * taxonomia em uso quebra a escrita no tenant inteiro. `deal_type` não é rótulo — é a chave que
 * decide em que pipeline a oportunidade cai. Um admin desativando "renovacao" não deixaria uma
 * palavra feia numa tela: deixaria de existir destino para um negócio de renovação. Lista de
 * escolha editável pertence a rótulo; roteamento estrutural pertence ao código.
 *
 * ⚠ **Índice único parcial `(organization_id, deal_type)`**: o destino de um tipo tem de ser
 * determinístico. Se dois pipelines dissessem atender renovação, o roteamento teria de
 * desempatar por critério arbitrário (o mais antigo? o padrão?) e a resposta mudaria quando o
 * admin renomeasse algo. Um tipo, um pipeline. Pipeline sem tipo (`null`) continua existindo e
 * continua utilizável manualmente — só não é destino automático de nada.
 *
 * ⚠ **REGRA DE MIGRAÇÃO das oportunidades existentes** (o §2 exige que esteja declarada):
 *   a. Toda oportunidade existente vira `nova_venda` — é o default da coluna e descreve a
 *      realidade: o produto até hoje só tinha um funil, o de venda direta.
 *   b. **Nenhuma oportunidade é movida de pipeline.** Mover cards em massa reescreveria a etapa
 *      e a probabilidade de centenas de negócios reais sem ação humana, e criaria transições
 *      falsas em `opportunity_stage_history` — exatamente a série que a própria Fase 5 usa para
 *      calcular tempo médio por etapa. A oportunidade fica onde está; o tipo dirige as NOVAS.
 *   c. Em cada organização, **um** pipeline recebe `deal_type = nova_venda`: o marcado como
 *      padrão ou, na falta dele, o mais antigo (`distinct on` garante exatamente um por
 *      organização antes de o índice único existir — migration que cria índice único depois de
 *      um backfill precisa provar que o backfill não pode violá-lo, lição da 0042/§4.3 item 23).
 *   d. Os demais pipelines já existentes ficam com `deal_type` nulo: continuam funcionando, e o
 *      admin decide se e quando algum passa a atender renovação/expansão. Adivinhar isso pelo
 *      nome ("Renovações 2026") seria heurística sobre dado de cliente.
 *
 * --- (2) Metas multi-métrica: `sales_targets` deixa de ser só dinheiro ----------------------
 * `sales_targets` (migration 0025) tem `amount numeric(14,2)` + `currency`: meta exclusivamente
 * monetária. O §2 escopo 4 pede quatro grupos de métricas, cascata e metas pessoais.
 *
 * `amount` vira `target_value` (renomeada, não duplicada), mais `metric_key`, `unit`,
 * `direction`, `parent_target_id` e `source`. **Zero linhas na tabela hoje** (verificado no
 * banco real antes de escrever esta migration), então o rename é seguro e o default de cada
 * coluna nova descreve o que uma meta antiga teria sido: receita ganha em BRL, maior é melhor,
 * definida pela liderança.
 *
 * ⚠ `direction` existe por causa de duas métricas que o §2 chama pelo nome: **ciclo de venda** e
 * **tempo de resposta** são "menor é melhor". Sem essa coluna, "atingiu 150% da meta" seria lido
 * como sucesso num ciclo de vendas que dobrou de duração.
 *
 * ⚠ O check de alvo muda de "vendedor XOR equipe" para "no máximo um dos dois": alvo nulo nos
 * dois passa a significar **a organização inteira**, que é o topo da cascata
 * (organização → equipe → vendedor). Sem isso não há de onde descer.
 *
 * ⚠ `UPDATE` é concedido pela primeira vez (a 0025 deu só select/insert/delete, porque a Fase 18
 * do doc 12 não tinha edição). A cascata precisa: distribuir uma meta é criar filhas e ajustar
 * o que sobra, e refazer isso por delete+insert perderia o `id` que as filhas referenciam.
 *
 * --- (3) `pipeline_health_snapshots`: a série temporal que a aba de qualidade não tem ---------
 * O §2 escopo 5 pede "evolução no tempo" para Pipeline em risco e Qualidade dos dados. Hoje
 * ambos são recalculados do estado ATUAL a cada request — não existe nenhum registro de como
 * estavam ontem, e nenhuma tabela existente serve (o `audit_log` guarda mudança de linha, não
 * agregado, e reconstruir a foto de um dia a partir dele exigiria reprocessar o ledger inteiro).
 *
 * Uma linha por organização por dia, gravada pela varredura do Temporal. O jsonb guarda
 * **contadores brutos**, nunca o veredito: `opportunitiesWithRisks2Plus` e
 * `opportunitiesWithoutNextAction` são fatos; "risco alto" é a regra `opportunityRiskLevel()`
 * que vive em `AnalyticsService` e continua sendo aplicada na leitura. Guardar o veredito aqui
 * criaria uma segunda cópia da regra dentro do worker — a classe de bug registrada no §4.3
 * item 29.
 *
 * ⚠ Honestidade sobre a série: ela começa vazia. O primeiro ponto é o da primeira varredura
 * depois desta migration, e a tela precisa dizer isso em vez de desenhar uma linha reta.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  // === (1) tipo de negócio ===================================================================
  await db.schema.alterTable("pipelines").addColumn("deal_type", "text").execute();
  await sql`
    alter table pipelines add constraint pipelines_deal_type_ck
    check (deal_type is null or deal_type in ('nova_venda', 'renovacao', 'expansao'))
  `.execute(db);

  // Backfill ANTES do índice único, e escrito para não poder violá-lo: `distinct on
  // (organization_id)` devolve no máximo uma linha por organização, preferindo o pipeline
  // padrão e, no empate (ou na ausência dele), o mais antigo.
  await sql`
    update pipelines set deal_type = 'nova_venda'
    where id in (
      select distinct on (organization_id) id
      from pipelines
      order by organization_id, is_default desc, created_at asc, id asc
    )
  `.execute(db);

  await sql`
    create unique index pipelines_org_deal_type_uidx
    on pipelines (organization_id, deal_type)
    where deal_type is not null
  `.execute(db);

  await db.schema
    .alterTable("opportunities")
    .addColumn("deal_type", "text", (c) => c.notNull().defaultTo("nova_venda"))
    .execute();
  await sql`
    alter table opportunities add constraint opportunities_deal_type_ck
    check (deal_type in ('nova_venda', 'renovacao', 'expansao'))
  `.execute(db);
  await db.schema
    .createIndex("opportunities_org_deal_type_idx")
    .on("opportunities")
    .columns(["organization_id", "deal_type"])
    .execute();

  // === (2) metas multi-métrica ===============================================================
  await sql`alter table sales_targets rename column amount to target_value`.execute(db);
  await db.schema
    .alterTable("sales_targets")
    .addColumn("metric_key", "text", (c) => c.notNull().defaultTo("receita_ganha"))
    .execute();
  await db.schema
    .alterTable("sales_targets")
    .addColumn("unit", "text", (c) => c.notNull().defaultTo("BRL"))
    .execute();
  await db.schema
    .alterTable("sales_targets")
    .addColumn("direction", "text", (c) => c.notNull().defaultTo("maior_melhor"))
    .execute();
  await db.schema
    .alterTable("sales_targets")
    .addColumn("source", "text", (c) => c.notNull().defaultTo("lider"))
    .execute();
  await db.schema
    .alterTable("sales_targets")
    .addColumn("parent_target_id", "uuid", (c) =>
      c.references("sales_targets.id").onDelete("set null"),
    )
    .execute();
  await db.schema.alterTable("sales_targets").addColumn("label", "text").execute();

  await sql`
    alter table sales_targets add constraint sales_targets_direction_ck
    check (direction in ('maior_melhor', 'menor_melhor'))
  `.execute(db);
  await sql`
    alter table sales_targets add constraint sales_targets_source_ck
    check (source in ('lider', 'pessoal'))
  `.execute(db);
  await sql`
    alter table sales_targets add constraint sales_targets_value_ck
    check (target_value >= 0)
  `.execute(db);
  // Meta pessoal é sempre de uma pessoa: sem `user_id` não há a quem mostrá-la, e ela ficaria
  // visível como meta da organização — o oposto de "visível só para quem a criou".
  await sql`
    alter table sales_targets add constraint sales_targets_personal_ck
    check (source <> 'pessoal' or user_id is not null)
  `.execute(db);
  await sql`
    alter table sales_targets add constraint sales_targets_parent_self_ck
    check (parent_target_id is null or parent_target_id <> id)
  `.execute(db);

  // "vendedor XOR equipe" vira "no máximo um dos dois" — nenhum dos dois = organização inteira,
  // topo da cascata.
  await sql`alter table sales_targets drop constraint sales_targets_target_ck`.execute(db);
  await sql`
    alter table sales_targets add constraint sales_targets_target_ck
    check (user_id is null or team_id is null)
  `.execute(db);

  await sql`
    create index sales_targets_parent_idx on sales_targets (parent_target_id)
    where parent_target_id is not null
  `.execute(db);
  // Duas metas do mesmo alvo, métrica, período e origem são sempre erro de cadastro (a segunda
  // apenas torna a apuração ambígua). `coalesce` com UUID nulo canônico porque `unique` no
  // Postgres não compara nulo com nulo.
  await sql`
    create unique index sales_targets_unique_scope_idx on sales_targets (
      organization_id,
      coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(team_id, '00000000-0000-0000-0000-000000000000'::uuid),
      metric_key,
      period_start,
      period_end,
      source
    )
  `.execute(db);

  await sql`create policy sales_targets_update on sales_targets for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant update on sales_targets to cmcrm_app`.execute(db);

  // === (3) série histórica de saúde do pipeline ==============================================
  await db.schema
    .createTable("pipeline_health_snapshots")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("captured_on", "date", (c) => c.notNull())
    .addColumn("metrics", "jsonb", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`
    create unique index pipeline_health_snapshots_org_day_uidx
    on pipeline_health_snapshots (organization_id, captured_on)
  `.execute(db);
  await sql`alter table pipeline_health_snapshots enable row level security`.execute(db);
  await sql`alter table pipeline_health_snapshots force row level security`.execute(db);
  await sql`create policy pipeline_health_snapshots_select on pipeline_health_snapshots for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy pipeline_health_snapshots_insert on pipeline_health_snapshots for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy pipeline_health_snapshots_update on pipeline_health_snapshots for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on pipeline_health_snapshots to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("pipeline_health_snapshots").execute();

  await sql`revoke update on sales_targets from cmcrm_app`.execute(db);
  await sql`drop policy if exists sales_targets_update on sales_targets`.execute(db);
  await sql`drop index if exists sales_targets_unique_scope_idx`.execute(db);
  await sql`drop index if exists sales_targets_parent_idx`.execute(db);
  await sql`alter table sales_targets drop constraint sales_targets_target_ck`.execute(db);
  await sql`
    alter table sales_targets add constraint sales_targets_target_ck
    check ((user_id is not null and team_id is null) or (user_id is null and team_id is not null))
  `.execute(db);
  await sql`alter table sales_targets drop constraint sales_targets_parent_self_ck`.execute(db);
  await sql`alter table sales_targets drop constraint sales_targets_personal_ck`.execute(db);
  await sql`alter table sales_targets drop constraint sales_targets_value_ck`.execute(db);
  await sql`alter table sales_targets drop constraint sales_targets_source_ck`.execute(db);
  await sql`alter table sales_targets drop constraint sales_targets_direction_ck`.execute(db);
  await db.schema.alterTable("sales_targets").dropColumn("label").execute();
  await db.schema.alterTable("sales_targets").dropColumn("parent_target_id").execute();
  await db.schema.alterTable("sales_targets").dropColumn("source").execute();
  await db.schema.alterTable("sales_targets").dropColumn("direction").execute();
  await db.schema.alterTable("sales_targets").dropColumn("unit").execute();
  await db.schema.alterTable("sales_targets").dropColumn("metric_key").execute();
  await sql`alter table sales_targets rename column target_value to amount`.execute(db);

  await sql`drop index if exists opportunities_org_deal_type_idx`.execute(db);
  await sql`alter table opportunities drop constraint opportunities_deal_type_ck`.execute(db);
  await db.schema.alterTable("opportunities").dropColumn("deal_type").execute();

  await sql`drop index if exists pipelines_org_deal_type_uidx`.execute(db);
  await sql`alter table pipelines drop constraint pipelines_deal_type_ck`.execute(db);
  await db.schema.alterTable("pipelines").dropColumn("deal_type").execute();
}
