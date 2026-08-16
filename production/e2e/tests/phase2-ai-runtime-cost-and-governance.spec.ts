import "dotenv/config";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { createDb, createPool, withTenant } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 2 do plano de produção (doc 14 §2) — provas reais dos critérios de aceite do runtime
 * de IA. Chamadas de IA REAIS (OpenAI, credencial `OPENAI_API_KEY` do host); nenhum mock.
 *
 * O que este arquivo prova, na ordem dos critérios do §2:
 * 1. Execução real registra custo, provedor, modelo e cache de prompt em `ai_runs` E soma ao
 *    acumulado mensal (antes desta fase o custo do agente somava, mas sem provedor/modelo, e
 *    briefing/transcrição/OCR não somavam nada).
 * 2. `dry_run` executa sem custo — acumulado mensal idêntico antes e depois.
 * 3. `autonomy_level` muda o comportamento real do agente.
 * 4. O toggle por agente barra a execução, inclusive no caminho que o disparo automático usa.
 *
 * O retry com backoff (item 1 do §2), o truncamento como falha (item 7), o `strict` (item 9)
 * e a tabela de preços por tarefa são provados em `infra/temporal/test/ai-runtime-fase2.spec.ts`,
 * onde dá para forçar um 429 real do provedor sem depender de um rate limit acontecer por
 * acaso durante o e2e.
 */

const API = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";

type Db = ReturnType<typeof createDb>;

/**
 * Toda leitura passa por `withTenant`: a role `cmcrm_app` tem RLS forçado e, sem a GUC de
 * organização definida, qualquer `select` volta vazio — silenciosamente. Abrir e fechar a
 * conexão por consulta é desperdício aceitável num teste e evita vazar pool entre casos.
 */
async function readTenant<T>(organizationId: string, fn: (trx: Db) => Promise<T>): Promise<T> {
  const kysely = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  try {
    return await withTenant(kysely, { organizationId }, fn as never);
  } finally {
    await kysely.destroy();
  }
}

async function bootstrapOrg(request: APIRequestContext, slug: string, cnpj: string) {
  const stamp = Date.now();
  const adminEmail = `admin@${slug}-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const orgDisplayName = `Fase2 ${slug} ${stamp}`;
  const response = await request.post(`${API}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin ${slug}`, email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj,
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: `Equipe ${slug}` }],
    },
  });
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { organizationId: string };
  expect(body.organizationId).toBeTruthy();
  return { adminEmail, adminPassword, organizationId: body.organizationId };
}

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(email);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);
}

/** Lead real com dado incompleto — a condição que o agente "Qualidade do CRM" foi instruído a detectar. */
async function createIncompleteLead(page: Page, channelHandle: string) {
  await page.goto("/app/leads");
  await page.getByRole("button", { name: "+ Lead" }).click();
  await page.locator("#lead-channel").fill(channelHandle);
  await page.getByRole("button", { name: "Criar lead" }).click();
  await expect(page.getByText(channelHandle)).toBeVisible();
  await page.getByText(channelHandle).click();
  await page.waitForURL(/\/app\/leads\/[0-9a-f-]+$/);
}

function monthlyUsage(organizationId: string): Promise<number> {
  return readTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("organizations")
      .select("ai_current_month_usage_usd as usage")
      .where("id", "=", organizationId)
      .executeTakeFirstOrThrow();
    return Number(row.usage);
  });
}

function latestRun(organizationId: string, mode: "real" | "dry_run") {
  return readTenant(organizationId, (trx) =>
    trx
      .selectFrom("ai_runs")
      .select([
        "id",
        "status",
        "cost_usd as costUsd",
        "provider",
        "model",
        "tokens_input as tokensInput",
        "tokens_cached_input as tokensCachedInput",
        "pricing_source as pricingSource",
      ])
      .where("organization_id", "=", organizationId)
      .where("mode", "=", mode)
      .orderBy("started_at", "desc")
      .executeTakeFirst(),
  );
}

test("execução real registra custo, provedor, modelo e cache em ai_runs — e soma ao acumulado mensal", async ({ page, request }) => {
  test.setTimeout(240_000);
  const { adminEmail, adminPassword, organizationId } = await bootstrapOrg(request, "custo", "11.222.333/0001-44");
  await login(page, adminEmail, adminPassword);

  const usageBefore = await monthlyUsage(organizationId);

  const firstHandle = `+55 11 7${String(Date.now()).slice(-8)}`;
  await createIncompleteLead(page, firstHandle);
  await page.getByRole("button", { name: "Analisar com IA" }).click();
  await expect(page.locator("#ai-analysis-result")).toBeVisible({ timeout: 90_000 });

  const firstRun = await latestRun(organizationId, "real");
  expect(firstRun).toBeTruthy();
  // Fase 2: sem estas três colunas, com fallback entre provedores e modelo por tarefa, seria
  // impossível reconstruir de onde veio cada dólar do painel de orçamento.
  expect(firstRun!.provider).toBe("openai");
  expect(firstRun!.model).toBeTruthy();
  expect(firstRun!.pricingSource).toBe("catalog");
  expect(Number(firstRun!.costUsd)).toBeGreaterThan(0);

  const usageAfterFirst = await monthlyUsage(organizationId);
  expect(usageAfterFirst).toBeGreaterThan(usageBefore);

  // --- cache de prompt na execução repetida do MESMO agente -----------------------------
  // O prefixo (guardrail + system prompt + schemas de tools) é idêntico entre execuções e a
  // OpenAI cacheia sozinha a partir de 1024 tokens. O runtime precisa REGISTRAR o que o
  // provedor informou — se o prefixo daquele agente ficar abaixo do mínimo do modelo, zero é
  // resposta legítima do provedor (é a ressalva que o próprio doc 14 §2 item 2 antecipa).
  const secondHandle = `+55 11 6${String(Date.now()).slice(-8)}`;
  await createIncompleteLead(page, secondHandle);
  await page.getByRole("button", { name: "Analisar com IA" }).click();
  await expect(page.locator("#ai-analysis-result")).toBeVisible({ timeout: 90_000 });

  const secondRun = await latestRun(organizationId, "real");
  console.log(
    `[fase2] cache de prompt — 1a execucao: ${firstRun!.tokensCachedInput}/${firstRun!.tokensInput} tokens cacheados; ` +
      `2a execucao: ${secondRun!.tokensCachedInput}/${secondRun!.tokensInput}`,
  );
  expect(secondRun!.tokensCachedInput).not.toBeNull();
  expect(Number(secondRun!.tokensInput)).toBeGreaterThan(0);
  expect(await monthlyUsage(organizationId)).toBeGreaterThan(usageAfterFirst);
});

test("dry_run executa sem gastar dinheiro real (acumulado idêntico antes e depois)", async ({ page, request }) => {
  test.setTimeout(180_000);
  const { adminEmail, adminPassword, organizationId } = await bootstrapOrg(request, "dryrun", "55.666.777/0001-88");
  await login(page, adminEmail, adminPassword);

  const usageBefore = await monthlyUsage(organizationId);

  // `/app/admin/ai/runs` é o caminho real do administrador para "experimentar" um agente
  // antes de ligá-lo de verdade — o seletor de modo já vem em `dry_run`.
  await page.goto("/app/admin/ai/runs");
  await expect(page.locator("#run-mode")).toHaveValue("dry_run");
  await page.locator("#run-agent-key").selectOption("qualidade-crm");
  await page.locator("#run-trigger-button").click();
  await expect(page.locator("#run-detail-panel")).toBeVisible({ timeout: 60_000 });

  const dryRun = await latestRun(organizationId, "dry_run");
  expect(dryRun).toBeTruthy();
  expect(Number(dryRun!.costUsd ?? 0)).toBe(0);
  // Antes desta fase, "testar o agente" chamava o provedor e cobrava: o acumulado subia.
  expect(await monthlyUsage(organizationId)).toBe(usageBefore);
});

test("autonomy_level 'sempre_humana' muda o comportamento real do agente (nenhuma ação proposta)", async ({ page, request }) => {
  test.setTimeout(180_000);
  const { adminEmail, adminPassword, organizationId } = await bootstrapOrg(request, "autonomia", "22.333.444/0001-55");
  await login(page, adminEmail, adminPassword);

  await page.goto("/app/admin/ai/autonomy");
  const autonomySelect = page.locator("#autonomy-select-qualidade-crm");
  await expect(autonomySelect).toBeVisible();
  // Achado real ao rodar: o PATCH de `updateAgentSettings` termina rápido demais (LAN local)
  // para o polling do `expect(...).toBeDisabled()` capturar de forma confiável a janela em
  // que `savingKey` fica setado — o <select> já podia estar de volta a `enabled` antes do
  // primeiro poll, fazendo o teste falhar por timing, não por bug real. Sinal real e sem
  // corrida: a própria resposta de rede do PATCH `/ai/agents/:key/settings`.
  await Promise.all([
    page.waitForResponse(
      (response) => response.url().includes("/ai/agents/qualidade-crm/settings") && response.request().method() === "PATCH",
    ),
    autonomySelect.selectOption("sempre_humana"),
  ]);
  await expect(autonomySelect).toHaveValue("sempre_humana");

  const setting = await readTenant(organizationId, (trx) =>
    trx
      .selectFrom("ai_agent_settings")
      .select(["autonomy_level as autonomyLevel"])
      .where("organization_id", "=", organizationId)
      .where("agent_key", "=", "qualidade-crm")
      .executeTakeFirst(),
  );
  expect(setting?.autonomyLevel).toBe("sempre_humana");

  const channelHandle = `+55 11 5${String(Date.now()).slice(-8)}`;
  await createIncompleteLead(page, channelHandle);
  await page.getByRole("button", { name: "Analisar com IA" }).click();
  await expect(page.locator("#ai-analysis-result")).toBeVisible({ timeout: 90_000 });

  // Com 'sempre_humana' o agente perde `propose_suggestion`: a execução acontece, mas NENHUMA
  // aprovação de IA é criada. No baseline ('pacote_aprovacao') ela seria — é essa diferença
  // que prova o efeito real do campo, que até esta fase não tinha nenhuma referência no runtime.
  const approvals = await readTenant(organizationId, (trx) =>
    trx.selectFrom("approvals").select(["id"]).where("organization_id", "=", organizationId).where("category", "=", "ia").execute(),
  );
  expect(approvals).toHaveLength(0);
});

test("agente desabilitado na Administração é barrado antes de qualquer chamada paga", async ({ page, request }) => {
  test.setTimeout(180_000);
  const { adminEmail, adminPassword, organizationId } = await bootstrapOrg(request, "toggle", "33.444.555/0001-66");
  await login(page, adminEmail, adminPassword);

  await page.goto("/app/admin/ai/autonomy");
  const agentCard = page.locator("div").filter({ has: page.locator("#autonomy-select-qualidade-crm") }).last();
  await expect(agentCard).toBeVisible();
  await agentCard.getByRole("button", { name: "Desabilitar" }).click();
  await expect(agentCard.getByRole("button", { name: "Habilitar" })).toBeVisible({ timeout: 10_000 });

  const setting = await readTenant(organizationId, (trx) =>
    trx
      .selectFrom("ai_agent_settings")
      .select(["enabled"])
      .where("organization_id", "=", organizationId)
      .where("agent_key", "=", "qualidade-crm")
      .executeTakeFirst(),
  );
  expect(setting?.enabled).toBe(false);

  const usageBefore = await monthlyUsage(organizationId);
  const channelHandle = `+55 11 4${String(Date.now()).slice(-8)}`;
  await createIncompleteLead(page, channelHandle);
  // A UI recusa disparar um agente desligado (checagem do serviço); e o custo não sobe de
  // qualquer forma — que é o ponto: o disparo deixou de contornar o toggle.
  await page.getByRole("button", { name: "Analisar com IA" }).click();
  // Sinal real do ciclo do handler terminar (`aiRunning` volta a false no `finally` de
  // `handleAnalyzeWithAi`, LeadDetailPage.tsx) — nunca dispara a chamada paga porque o
  // serviço barra antes (comentário acima), então não há resposta de rede para esperar; o
  // texto do botão voltando ao normal é o melhor sinal observável de "o clique terminou".
  await expect(page.getByRole("button", { name: "Analisar com IA" })).toBeVisible({ timeout: 15_000 });
  expect(await monthlyUsage(organizationId)).toBe(usageBefore);
});
