import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { createDb, createPool, withTenant } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 6 do plano de produção (doc 14 §2) — os **cinco critérios de aceite funcionais**, de
 * ponta a ponta, contra a instância real (HTTPS, Keycloak real, Postgres real, IA real).
 *
 * | Critério do §2 | Teste |
 * |---|---|
 * | Abrir uma conta duas vezes não gera custo na segunda (cache provado) | 1 |
 * | Health score muda quando um fator real muda, e os fatores são exibidos | 2 |
 * | Aprovação de desconto aparece no Meu Dia e é decidida ali | 3 |
 * | Gestor e vendedor veem blocos diferentes — provado com dois usuários | 4 |
 * | Análise de IA: clicar num card da galeria produz gráfico real | 5 |
 *
 * O critério 6 (screenshots em 3 breakpoints com crítica visual) vive em `phase6-visual.spec.ts`,
 * mesmo arranjo das fases 4 e 5.
 */

const API = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
const stamp = Date.now();

type Db = ReturnType<typeof createDb>;

async function readTenant<T>(organizationId: string, fn: (trx: Db) => Promise<T>): Promise<T> {
  const kysely = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  try {
    return await withTenant(kysely, { organizationId }, fn as never);
  } finally {
    await kysely.destroy();
  }
}

async function bootstrapOrg(request: APIRequestContext, label: string, cnpj: string) {
  const adminEmail = `admin@${label}-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const orgDisplayName = `Fase6 ${label} ${stamp}`;
  const response = await request.post(`${API}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin ${label}`, email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj,
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: `Equipe ${label}` }],
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as { organizationId: string };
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

async function tokenFromBrowser(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index);
        if (!key?.startsWith("oidc.user:")) continue;
        const raw = store.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as { access_token?: string };
        if (parsed.access_token) return parsed.access_token;
      }
    }
    return null;
  });
  expect(token, "token de sessão não encontrado no storage do browser").toBeTruthy();
  return token as string;
}

/** Convite real cria o usuário com senha temporária e o Keycloak força a troca no 1º acesso. */
async function loginWithForcedPasswordChange(
  page: Page,
  email: string,
  temporaryPassword: string,
  newPassword: string,
) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(email);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(temporaryPassword);
  await page.locator("#kc-login").click();
  await page.waitForLoadState("networkidle");
  if (!page.url().endsWith("/app")) {
    const passwordInputs = page.locator('input[type="password"]');
    await passwordInputs.nth(0).fill(newPassword);
    await passwordInputs.nth(1).fill(newPassword);
    await page.locator('input[type="submit"], button[type="submit"]').first().click();
    await page.waitForURL(/\/app$/);
  }
}

function authed(token: string) {
  return { Authorization: `Bearer ${token}`, "content-type": "application/json" };
}

/** O score é o número grande logo antes de "de 100" no cartão de saúde. */
async function readHealthScore(page: Page): Promise<number> {
  const raw = await page
    .locator('section:has-text("Health score da conta") span.text-3xl')
    .first()
    .innerText();
  return Number(raw.trim());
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

function countRuns(organizationId: string): Promise<number> {
  return readTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("ai_runs")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .executeTakeFirstOrThrow();
    return Number(row.total);
  });
}

// ═══════════════════════════════════════════════════════════════════════════════════════════
test("1. abrir a conta duas vezes não gera custo na segunda — o cache é real", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const { adminEmail, adminPassword, organizationId } = await bootstrapOrg(
    request,
    "cache",
    "11.222.333/0001-44",
  );
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);

  const company = await request
    .post(`${API}/companies`, {
      headers: authed(token),
      data: { name: `Conta Cache ${stamp}`, taxId: "47.960.950/0001-21", sector: "Varejo" },
    })
    .then(async (response) => {
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()) as { id: string };
    });

  // Abrir a aba ANTES de qualquer geração: os fatos determinísticos já aparecem, custo zero.
  const runsBeforeOpening = await countRuns(organizationId);
  await page.goto(`/app/companies/${company.id}`);
  await page.getByRole("tab", { name: "Inteligência" }).click();
  await expect(page.getByText("Health score da conta")).toBeVisible();
  await expect(page.getByText("Análise de IA ainda não gerada")).toBeVisible();
  expect(await countRuns(organizationId), "abrir a aba não pode criar execução de IA").toBe(
    runsBeforeOpening,
  );

  // Geração real: UMA chamada estruturada.
  await page.getByRole("button", { name: "Gerar análise" }).click();
  await expect(page.getByRole("button", { name: "Atualizar análise" })).toBeVisible({
    timeout: 180_000,
  });
  const usageAfterGeneration = await monthlyUsage(organizationId);
  const runsAfterGeneration = await countRuns(organizationId);
  expect(usageAfterGeneration, "a geração real precisa custar dinheiro de verdade").toBeGreaterThan(
    0,
  );

  // Segunda abertura: lê o cache. Nem custo novo, nem execução nova.
  await page.goto("/app/companies");
  await page.goto(`/app/companies/${company.id}`);
  await page.getByRole("tab", { name: "Inteligência" }).click();
  await expect(page.getByText("Análise de IA em cache")).toBeVisible();

  expect(await monthlyUsage(organizationId)).toBe(usageAfterGeneration);
  expect(await countRuns(organizationId)).toBe(runsAfterGeneration);
});

// ═══════════════════════════════════════════════════════════════════════════════════════════
test("2. o health score muda quando um fator real muda, e os fatores aparecem na tela", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "health", "22.333.444/0001-55");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);

  const company = await request
    .post(`${API}/companies`, {
      headers: authed(token),
      data: { name: `Conta Saúde ${stamp}`, taxId: "47.960.950/0001-21", sector: "Servicos" },
    })
    .then(async (response) => (await response.json()) as { id: string });

  await page.goto(`/app/companies/${company.id}`);
  await page.getByRole("tab", { name: "Inteligência" }).click();
  await expect(page.getByText("Health score da conta")).toBeVisible();

  // Conta recém-criada: sem contato nenhum — o fator aparece com o texto que o explica.
  await expect(page.getByText("Nenhum contato cadastrado nesta conta")).toBeVisible();
  const scoreBefore = await readHealthScore(page);

  // Muda um fator REAL: cria uma pessoa e vincula à empresa.
  const person = await request
    .post(`${API}/people`, {
      headers: authed(token),
      data: {
        name: `Contato Saúde ${stamp}`,
        emails: [`contato-${stamp}@exemplo.test`],
        companyId: company.id,
        decisionRole: "decisor-economico",
      },
    })
    .then(async (response) => {
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()) as { id: string };
    });
  expect(person.id).toBeTruthy();

  await page.reload();
  await page.getByRole("tab", { name: "Inteligência" }).click();
  await expect(page.getByText("Health score da conta")).toBeVisible();
  await expect(page.getByText("Nenhum contato cadastrado nesta conta")).toBeHidden();
  const scoreAfter = await readHealthScore(page);
  expect(scoreAfter, "cadastrar o primeiro contato tem de melhorar a saúde da conta").toBeGreaterThan(
    scoreBefore,
  );
});

// ═══════════════════════════════════════════════════════════════════════════════════════════
test("3. aprovação de desconto aparece no Meu Dia e é decidida ali", async ({ page, request }) => {
  test.setTimeout(180_000);
  const { adminEmail, adminPassword, organizationId } = await bootstrapOrg(
    request,
    "desconto",
    "33.444.555/0001-66",
  );
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);

  const company = await request
    .post(`${API}/companies`, {
      headers: authed(token),
      data: { name: `Conta Desconto ${stamp}`, taxId: "47.960.950/0001-21", sector: "Industria" },
    })
    .then(async (response) => (await response.json()) as { id: string });

  const opportunity = await request
    .post(`${API}/opportunities`, {
      headers: authed(token),
      data: { name: `Negócio Desconto ${stamp}`, companyId: company.id, value: 120000 },
    })
    .then(async (response) => {
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()) as { id: string };
    });

  const product = await request
    .post(`${API}/products`, {
      headers: authed(token),
      data: { code: `PRD-${stamp}`, name: `Produto ${stamp}`, referencePrice: 10000 },
    })
    .then(async (response) => {
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()) as { id: string };
    });

  // Desconto acima do teto da organização — é o que faz a proposta cair na fila `comerciais`.
  // Os itens vão no MESMO POST: é o contrato real de `CreateProposalDto` (não existe rota
  // separada de item).
  const proposal = await request
    .post(`${API}/proposals`, {
      headers: authed(token),
      data: {
        opportunityId: opportunity.id,
        items: [{ productId: product.id, quantity: 1, discountPercent: 40 }],
      },
    })
    .then(async (response) => {
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()) as { id: string };
    });

  const submit = await request.post(`${API}/approvals/proposal-submissions`, {
    headers: authed(token),
    data: { proposalId: proposal.id },
  });
  expect(submit.ok(), await submit.text()).toBeTruthy();

  const pendingCategories = await readTenant(organizationId, async (trx) =>
    trx.selectFrom("approvals").select(["category", "status"]).execute(),
  );
  expect(pendingCategories.some((row) => row.category === "comerciais")).toBeTruthy();

  // A prova do critério: a aprovação de DESCONTO aparece no Meu Dia (antes, só `ia` aparecia)…
  await page.goto("/app/today");
  await expect(page.getByText("Central de pendências")).toBeVisible();
  await expect(page.getByText("Desconto comercial").first()).toBeVisible();

  // …e é decidida ali mesmo.
  await page.getByRole("button", { name: "Rejeitar" }).first().click();
  await expect
    .poll(
      async () =>
        readTenant(organizationId, async (trx) => {
          const row = await trx
            .selectFrom("approval_items")
            .select("status")
            .orderBy("created_at", "desc")
            .executeTakeFirst();
          return row?.status ?? null;
        }),
      { timeout: 20_000 },
    )
    .toBe("rejeitado");
});

// ═══════════════════════════════════════════════════════════════════════════════════════════
test("4. gestor e vendedor veem blocos diferentes no Meu Dia", async ({ page, request }) => {
  test.setTimeout(180_000);
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "papel", "44.555.666/0001-77");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);

  // O admin gerencia a organização — recebe o bloco de equipe.
  await page.goto("/app/today");
  await expect(page.getByRole("heading", { name: "Meu Dia" })).toBeVisible();
  await expect(page.getByText("visão de gestor")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Equipe", exact: true })).toBeVisible();

  // Vendedor real, criado pela API, com perfil que não gerencia ninguém.
  const sellerEmail = `vendedor-${stamp}@fase6.test`;
  const invite = await request.post(`${API}/users/invite`, {
    headers: authed(token),
    data: {
      name: "Vendedor Fase 6",
      email: sellerEmail,
      permissionProfileSlug: "executivo-comercial",
    },
  });
  expect(invite.ok(), await invite.text()).toBeTruthy();
  const { temporaryPassword } = (await invite.json()) as { temporaryPassword: string };

  const context = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true });
  const sellerPage = await context.newPage();
  await loginWithForcedPasswordChange(
    sellerPage,
    sellerEmail,
    temporaryPassword,
    "NovaSenhaVendedor456!",
  );
  await sellerPage.goto("/app/today");
  await expect(sellerPage.getByRole("heading", { name: "Meu Dia" })).toBeVisible();
  await expect(sellerPage.getByText("visão de vendedor")).toBeVisible();
  await expect(sellerPage.getByRole("heading", { name: "Equipe", exact: true })).toBeHidden();
  await context.close();
});

// ═══════════════════════════════════════════════════════════════════════════════════════════
test("5. clicar num card da galeria da Análise de IA produz gráfico real", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "galeria", "55.666.777/0001-88");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);

  // Dado real para a análise ter o que analisar.
  const company = await request
    .post(`${API}/companies`, {
      headers: authed(token),
      data: { name: `Conta Galeria ${stamp}`, taxId: "47.960.950/0001-21", sector: "Varejo" },
    })
    .then(async (response) => (await response.json()) as { id: string });
  for (const value of [50000, 90000]) {
    const response = await request.post(`${API}/opportunities`, {
      headers: authed(token),
      data: { name: `Negócio ${value} ${stamp}`, companyId: company.id, value },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  }

  await page.goto("/app/intelligence/ai-analysis");
  await expect(page.getByRole("heading", { name: "Análise de IA" })).toBeVisible();
  await expect(page.getByText("Análises prontas")).toBeVisible();

  await page.getByRole("button", { name: /Retrato do pipeline agora/ }).click();
  // Execução real do agente `analise-ia` com as ferramentas de consulta reais. O critério do §2
  // é "produz gráfico real": exigimos o SVG do recharts, que só existe quando um bloco de
  // gráfico real foi renderizado com dado real.
  await expect(page.locator("svg.recharts-surface").first()).toBeVisible({ timeout: 240_000 });

  // Refinamento conversacional: o segundo turno reusa o histórico da conversa.
  await page.locator("#analysis-prompt").fill("agora resuma em uma frase só, sem gráficos novos");
  await page.getByRole("button", { name: "Refinar" }).click();
  await expect
    .poll(async () => page.locator("text=Refinar esta análise").count(), { timeout: 180_000 })
    .toBeGreaterThan(0);
});
