import { Kysely, sql } from "kysely";

/**
 * Fase 2 do plano de produção (doc 14 §2) — runtime de IA: custo real e modelo por tarefa.
 *
 * 1. `organizations.ai_model_overrides` (jsonb): seleção de modelo POR TIPO DE TAREFA,
 *    configurável por organização — `{"raciocinio": {"provider": "anthropic", "model": "..."}}`.
 *    Nasce `null` (usa o catálogo padrão de `infra/temporal/src/ai/model-catalog.ts`), então
 *    nenhuma organização existente muda de comportamento por causa desta migration.
 *
 * 2. Colunas de custo em `ai_runs` que faltavam para o painel de orçamento parar de mentir:
 *    - `provider`/`model`: qual provedor/modelo REALMENTE atendeu a execução (com fallback
 *      entre provedores, isso deixa de ser dedutível da configuração da organização).
 *    - `tokens_cached_input`/`tokens_cache_write`: cache de prompt tem preço próprio; sem
 *      estas colunas o custo cacheado seria cobrado ao preço cheio de entrada.
 *    - `pricing_source`: 'catalog' quando o preço do modelo foi conferido, 'fallback' quando é
 *      estimativa a partir do modelo base do mesmo tipo de tarefa (override para um id que o
 *      catálogo não conhece). Honestidade sobre dado ausente (doc 14 §1.2 princípio 5).
 *
 * 3. `ai_runs.agent_key` passa a aceitar as execuções de IA que NÃO são de agente e cujo
 *    custo era simplesmente descartado até aqui (briefing de reunião, transcrição, OCR de
 *    CNPJ, embeddings). Não há mudança de schema para isso — `agent_key` já é texto livre —
 *    mas os valores reservados ficam registrados aqui: 'sistema:briefing-reuniao',
 *    'sistema:transcricao-reuniao', 'sistema:ocr-cnpj', 'sistema:embeddings-documento'.
 *
 * Nada é backfillado: execuções antigas continuam com `provider`/`model` nulos, que a UI
 * mostra como "não registrado" em vez de inventar o modelo que teria sido usado.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("organizations").addColumn("ai_model_overrides", "jsonb").execute();

  await db.schema
    .alterTable("ai_runs")
    .addColumn("provider", "text")
    .addColumn("model", "text")
    .addColumn("tokens_cached_input", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("tokens_cache_write", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("pricing_source", "text")
    .execute();

  /**
   * Achado REAL do e2e desta fase (não hipotético): `ai_runs.cost_usd` é `numeric(10,6)`, mas
   * o acumulado mensal `organizations.ai_current_month_usage_usd` era `numeric(10,2)`. Uma
   * execução de agente custa tipicamente entre US$ 0,0001 e US$ 0,001 — ou seja, TODA execução
   * somava 0,00 ao acumulado e o painel de orçamento continuava reportando zero por
   * arredondamento, mesmo com o custo corretamente medido e gravado em `ai_runs`. O e2e
   * `phase2-ai-runtime-cost-and-governance.spec.ts` pegou isso na asserção "acumulado depois >
   * acumulado antes". Sobe para `numeric(14,6)`, a mesma escala do custo por execução.
   *
   * O teto (`ai_monthly_budget_usd`) continua em 2 casas de propósito: é um valor configurado
   * por uma pessoa, em dólares inteiros e centavos.
   */
  await sql`alter table organizations alter column ai_current_month_usage_usd type numeric(14,6)`.execute(
    db,
  );

  // Consulta real do acumulado mensal por organização (card de billing da Fase 3 e o
  // orçamento verificado antes de cada chamada): hoje varre `ai_runs` inteira por
  // organização + mês. Índice parcial só sobre execuções que custaram dinheiro.
  await sql`
    create index ai_runs_org_started_cost_idx
      on ai_runs (organization_id, started_at desc)
      where cost_usd > 0
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists ai_runs_org_started_cost_idx`.execute(db);
  await sql`alter table organizations alter column ai_current_month_usage_usd type numeric(10,2)`.execute(
    db,
  );
  await db.schema
    .alterTable("ai_runs")
    .dropColumn("pricing_source")
    .dropColumn("tokens_cache_write")
    .dropColumn("tokens_cached_input")
    .dropColumn("model")
    .dropColumn("provider")
    .execute();
  await db.schema.alterTable("organizations").dropColumn("ai_model_overrides").execute();
}
