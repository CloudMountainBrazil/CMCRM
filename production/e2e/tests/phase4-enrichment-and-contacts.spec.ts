import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 4 do plano de produção (doc 14 §2) — os quatro critérios de aceite, de ponta a ponta,
 * contra a instância real (HTTPS, Keycloak real, Postgres real) e contra a **API real da
 * Econodata**, com a credencial real.
 *
 * | Critério do §2 | Teste |
 * |---|---|
 * | Enriquecimento real de um CNPJ verdadeiro com fonte e data por campo | 1 |
 * | Campo editado à mão sobrevive a um re-enriquecimento | 2 |
 * | Cota respeitada: consumo visível e bloqueio ao atingir o teto | 3 |
 * | Organograma monta a partir de dados reais e recusa ciclo | 4 |
 *
 * ### Por que o CNPJ é sempre o mesmo (47.960.950/0001-21, Magazine Luiza)
 * Não é preferência: é controle de custo real. A Econodata cobra por campo/item **entregue** e
 * a conta de teste tem saldo finito. A regra de "re-acesso grátis por 24h" torna a re-consulta
 * do mesmo CNPJ, **com o mesmo volume de itens já adquirido**, gratuita — medido nesta fase:
 * `X-Tokens-Charged: 0`, saldo inalterado. Trocar de CNPJ a cada execução transformaria a suíte
 * numa fatura. O dado continua 100% real: nada aqui é mock.
 *
 * ⚠ Sem `ECONODATA_API_KEY` no ambiente, os testes que dependem da Econodata são **pulados**
 * (`test.skip`) em vez de passarem contra um simulacro — doc 14 §6.1: "sem credencial ou dado
 * real, diga isso no relatório; nunca simule sucesso".
 */

const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
const econodataKey = process.env.ECONODATA_API_KEY ?? "";

/** CNPJ real, ativo, com decisores e faturamento na base da Econodata. */
const REAL_CNPJ = "47.960.950/0001-21";

async function bootstrapOrg(request: APIRequestContext, label: string) {
  const adminEmail = `admin@${label}-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const orgDisplayName = `${label} ${stamp}`;
  const response = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin ${label}`, email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "55.666.777/0001-88",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Base E2E" }],
    },
  });
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { organizationId: string };
  return { adminEmail, adminPassword, organizationId: body.organizationId };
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

function authed(token: string) {
  return { Authorization: `Bearer ${token}`, "content-type": "application/json" };
}

/** D05: a credencial da Econodata é da ORGANIZAÇÃO, cifrada no banco — não vem de env no runtime. */
async function configureEconodata(request: APIRequestContext, token: string) {
  const response = await request.put(`${apiBase}/integrations/catalog/econodata`, {
    headers: authed(token),
    data: { enabled: true, values: { apiKey: econodataKey } },
  });
  expect(response.ok(), `falha ao configurar a Econodata: ${await response.text()}`).toBeTruthy();
}

async function createCompany(request: APIRequestContext, token: string, name: string) {
  const response = await request.post(`${apiBase}/companies`, {
    headers: authed(token),
    data: { name, taxId: REAL_CNPJ, sector: "Varejo" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as { id: string };
}

interface EnrichmentField {
  fieldKey: string;
  value: unknown;
  source: string | null;
  sourceDetail: string | null;
  confidence: string | null;
  observedAt: string | null;
  isManual: boolean;
  suggestedValue: unknown;
}

interface EnrichmentPayload {
  fields: EnrichmentField[];
  latestRun: { status: string; tokensCharged: number; fieldsSkippedManual: number } | null;
  quota: { currentMonthTokens: number; monthlyTokenCap: number | null; econodataConfigured: boolean };
}

async function getEnrichment(request: APIRequestContext, token: string, companyId: string) {
  const response = await request.get(`${apiBase}/companies/${companyId}/enrichment`, {
    headers: authed(token),
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as EnrichmentPayload;
}

async function runEnrichment(request: APIRequestContext, token: string, companyId: string) {
  const response = await request.post(`${apiBase}/companies/${companyId}/enrichment/run`, {
    headers: authed(token),
    data: {},
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as {
    status: string;
    tokensCharged: number;
    estimatedTokens: number | null;
    fieldsWritten: number;
    fieldsSkippedManual: number;
    sources: string[];
    errorMessage: string | null;
  };
}

function field(payload: EnrichmentPayload, key: string): EnrichmentField | undefined {
  return payload.fields.find((entry) => entry.fieldKey === key);
}

// =============================================================================================
// Critério 1 — enriquecimento real com fonte e data POR CAMPO
// =============================================================================================
test("enriquecimento real de CNPJ verdadeiro traz faturamento, headcount, sócios e decisores com fonte e data por campo", async ({
  page,
  request,
}) => {
  test.skip(!econodataKey, "ECONODATA_API_KEY ausente — não simulamos a fonte externa");

  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase4-enriq");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);
  await configureEconodata(request, token);

  const company = await createCompany(request, token, `Magazine Luiza E2E ${stamp}`);
  const run = await runEnrichment(request, token, company.id);

  // As DUAS fontes responderam. `parcial` significaria que uma delas falhou.
  expect(run.sources.sort(), run.errorMessage ?? "").toEqual(["brasilapi", "econodata"]);
  expect(run.status).toBe("concluido");
  expect(run.fieldsWritten).toBeGreaterThan(10);

  const payload = await getEnrichment(request, token, company.id);

  // --- faturamento: valor, faixa e a ORIGEM que a própria Econodata devolve ------------------
  const revenue = field(payload, "annualRevenue");
  expect(revenue, "faturamento não veio da Econodata").toBeTruthy();
  expect(revenue!.source).toBe("econodata");
  expect(revenue!.sourceDetail).toBeTruthy();
  expect((revenue!.value as { min: number; max: number }).min).toBeGreaterThan(0);

  // --- headcount: idem, com origem própria (medida real: "Linkedin") -------------------------
  const headcount = field(payload, "headcount");
  expect(headcount!.source).toBe("econodata");
  expect(headcount!.sourceDetail).toBeTruthy();

  // --- sócios (QSA) --------------------------------------------------------------------------
  const partners = field(payload, "partners");
  expect(Array.isArray(partners!.value)).toBe(true);
  expect((partners!.value as unknown[]).length).toBeGreaterThan(0);

  // --- precedência de fonte declarada: o cadastral vem da BrasilAPI --------------------------
  expect(field(payload, "cnaeCode")!.source).toBe("brasilapi");
  expect(field(payload, "registrationStatus")!.source).toBe("brasilapi");

  // --- decisores viraram PESSOAS reais, com os campos que a aba antes descartava -------------
  const peopleResponse = await request.get(`${apiBase}/people?companyId=${company.id}`, {
    headers: authed(token),
  });
  const people = (await peopleResponse.json()) as {
    name: string;
    title: string | null;
    decisionLevel: string | null;
    department: string | null;
    enrichmentSource: string | null;
    enrichmentObservedAt: string | null;
    phones: string[];
  }[];
  expect(people.length, "nenhum decisor foi gravado").toBeGreaterThan(0);
  const withLevel = people.filter((person) => person.decisionLevel);
  expect(withLevel.length, "nível de decisão não foi gravado").toBeGreaterThan(0);
  expect(withLevel[0]!.enrichmentSource).toBe("econodata");
  // `dataDado`: a data da FONTE, não a da consulta.
  expect(withLevel[0]!.enrichmentObservedAt).toBeTruthy();
  // O contrato NÃO tem telefone no decisor — o cliente antigo gravava `[undefined]`.
  expect(people.every((person) => person.phones.length === 0)).toBe(true);

  // --- a ficha MOSTRA (era o achado do escopo 4: dado buscado, gravado e descartado na UI) ----
  await page.goto(`/app/companies/${company.id}`);
  const card = page.getByText("Dados enriquecidos");
  await expect(card).toBeVisible();
  await expect(page.getByText("Faturamento anual")).toBeVisible();
  await expect(page.getByText("Funcionários", { exact: true })).toBeVisible();
  // Proveniência visível na tela, não só no banco.
  await expect(page.getByText(/via /).first()).toBeVisible();
});

// =============================================================================================
// Critério 2 — campo editado à mão sobrevive ao re-enriquecimento
// =============================================================================================
test("campo editado à mão sobrevive a um re-enriquecimento e a divergência fica registrada", async ({
  page,
  request,
}) => {
  test.skip(!econodataKey, "ECONODATA_API_KEY ausente — não simulamos a fonte externa");

  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase4-manual");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);
  await configureEconodata(request, token);

  const company = await createCompany(request, token, `Manual Wins E2E ${stamp}`);
  await runEnrichment(request, token, company.id);

  const before = await getEnrichment(request, token, company.id);
  const original = field(before, "legalName")!.value;
  expect(original).toBeTruthy();

  const myValue = `RAZAO SOCIAL CORRIGIDA A MAO ${stamp}`;
  const patch = await request.patch(`${apiBase}/companies/${company.id}/enrichment/field`, {
    headers: authed(token),
    data: { fieldKey: "legalName", value: myValue },
  });
  expect(patch.ok(), await patch.text()).toBeTruthy();

  // Re-enriquecimento REAL — a mesma fonte, que vai trazer de novo o valor original.
  const second = await runEnrichment(request, token, company.id);
  expect(second.fieldsSkippedManual).toBeGreaterThan(0);

  const after = await getEnrichment(request, token, company.id);
  const legalName = field(after, "legalName")!;
  // O que o usuário digitou continua valendo.
  expect(legalName.value).toBe(myValue);
  expect(legalName.isManual).toBe(true);
  expect(legalName.source).toBe("manual");
  // E o que a fonte trouxe não foi jogado fora: virou sugestão.
  expect(legalName.suggestedValue).toBe(original);

  // A coluna de `companies` também reflete a edição — a lista lê de lá.
  const detail = await request.get(`${apiBase}/companies/${company.id}`, {
    headers: authed(token),
  });
  expect(((await detail.json()) as { legalName: string }).legalName).toBe(myValue);

  // E a tela conta a história inteira: seu valor + o que a fonte diz.
  await page.goto(`/app/companies/${company.id}`);
  await expect(page.getByText("Editado por você").first()).toBeVisible();
  await expect(page.getByText(/seu valor foi mantido/i)).toBeVisible();
});

// =============================================================================================
// Critério 3 — cota: consumo visível e bloqueio ao atingir o teto
// =============================================================================================
test("teto de cota bloqueia a consulta paga ANTES de gastar, e o consumo fica visível", async ({
  page,
  request,
}) => {
  test.skip(!econodataKey, "ECONODATA_API_KEY ausente — não simulamos a fonte externa");

  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase4-cota");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);
  await configureEconodata(request, token);

  // Teto absurdamente baixo: qualquer consulta real custa mais que isto.
  const settings = await request.patch(`${apiBase}/enrichment/settings`, {
    headers: authed(token),
    data: { monthlyTokenCap: 1 },
  });
  expect(settings.ok(), await settings.text()).toBeTruthy();

  const company = await createCompany(request, token, `Cota E2E ${stamp}`);
  const run = await runEnrichment(request, token, company.id);

  expect(run.status).toBe("bloqueado_cota");
  // A estimativa foi obtida (custa 0 e não entrega dado) e comparada ANTES de gastar.
  expect(run.estimatedTokens).toBeGreaterThan(1);
  expect(run.tokensCharged).toBe(0);
  expect(run.errorMessage).toContain("teto mensal");
  // A BrasilAPI é gratuita e não entra na cota — o bloqueio é só da fonte paga.
  expect(run.sources).toContain("brasilapi");
  expect(run.sources).not.toContain("econodata");

  const quota = await request.get(`${apiBase}/enrichment/quota`, { headers: authed(token) });
  const body = (await quota.json()) as {
    monthlyTokenCap: number;
    currentMonthTokens: number;
    econodataConfigured: boolean;
    providerBalance: number | null;
  };
  expect(body.monthlyTokenCap).toBe(1);
  expect(body.econodataConfigured).toBe(true);
  // Saldo real lido do provedor (endpoint gratuito) — consumo visível de verdade.
  expect(body.providerBalance).not.toBeNull();

  await page.goto(`/app/companies/${company.id}`);
  await expect(page.getByText(/Enriquecimento bloqueado: teto de cota atingido/i)).toBeVisible();
  await expect(page.getByText(/teto mensal de enriquecimento atingido/i)).toBeVisible();
});

// =============================================================================================
// Critério 4 — organograma monta a partir de dado real e recusa ciclo
// =============================================================================================
test("organograma monta a partir dos decisores reais, sugere gestor por nível e recusa ciclo", async ({
  page,
  request,
}) => {
  test.skip(!econodataKey, "ECONODATA_API_KEY ausente — não simulamos a fonte externa");

  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase4-hier");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);
  await configureEconodata(request, token);

  const company = await createCompany(request, token, `Hierarquia E2E ${stamp}`);
  await runEnrichment(request, token, company.id);

  const hierarchyResponse = await request.get(`${apiBase}/people/hierarchy/${company.id}`, {
    headers: authed(token),
  });
  expect(hierarchyResponse.ok(), await hierarchyResponse.text()).toBeTruthy();
  const nodes = (await hierarchyResponse.json()) as {
    id: string;
    name: string;
    decisionLevel: string | null;
    reportsToPersonId: string | null;
    suggestedManagerId: string | null;
  }[];
  expect(nodes.length).toBeGreaterThan(1);

  // A sugestão existe e é derivada do nível de decisão real trazido pela fonte — não de IA.
  const suggested = nodes.find((node) => node.suggestedManagerId);
  expect(suggested, "nenhuma sugestão de gestor foi calculada").toBeTruthy();

  // O usuário CONFIRMA (D12) — a sugestão nunca foi gravada sozinha.
  expect(suggested!.reportsToPersonId).toBeNull();
  const confirm = await request.put(`${apiBase}/people/${suggested!.id}/reports-to`, {
    headers: authed(token),
    data: { managerId: suggested!.suggestedManagerId, fromSuggestion: true },
  });
  expect(confirm.ok(), await confirm.text()).toBeTruthy();

  // --- guarda de CICLO: o gestor não pode passar a reportar a quem reporta a ele -------------
  const cycle = await request.put(`${apiBase}/people/${suggested!.suggestedManagerId}/reports-to`, {
    headers: authed(token),
    data: { managerId: suggested!.id },
  });
  expect(cycle.status(), "ciclo A→B→A deveria ser recusado").toBe(400);
  expect(await cycle.text()).toContain("ciclo");

  // --- guarda de auto-vínculo ----------------------------------------------------------------
  const self = await request.put(`${apiBase}/people/${suggested!.id}/reports-to`, {
    headers: authed(token),
    data: { managerId: suggested!.id },
  });
  expect(self.status()).toBe(400);

  // --- guarda de TENANT: pessoa de outra organização não pode entrar no organograma ----------
  const other = await bootstrapOrg(request, "fase4-hier-outra");
  /**
   * Contexto de browser NOVO, não uma aba nova. O Keycloak mantém sessão SSO por cookie de
   * contexto: reaproveitar o contexto faria o segundo login pular a tela de usuário e voltar
   * autenticado como o PRIMEIRO admin — o teste passaria a comparar o tenant consigo mesmo, que
   * é exatamente o contrário do que ele existe para provar. (Falha real observada ao escrever
   * este spec: `waiting for locator('#username')` estourando o timeout.)
   */
  const otherContext = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true });
  const otherPage = await otherContext.newPage();
  await login(otherPage, other.adminEmail, other.adminPassword);
  const otherToken = await tokenFromBrowser(otherPage);
  const strangerResponse = await request.post(`${apiBase}/people`, {
    headers: authed(otherToken),
    data: { name: `Pessoa De Outro Tenant ${stamp}` },
  });
  expect(strangerResponse.ok()).toBeTruthy();
  const stranger = (await strangerResponse.json()) as { id: string };
  await otherPage.close();
  await otherContext.close();

  const crossTenant = await request.put(`${apiBase}/people/${suggested!.id}/reports-to`, {
    headers: authed(token),
    data: { managerId: stranger.id },
  });
  // 404 e não 403: a RLS faz a pessoa do outro tenant simplesmente não existir daqui — o
  // endpoint não confirma nem nega que aquele id exista em algum lugar.
  expect(crossTenant.status()).toBe(404);

  // --- a aba mostra a árvore montada ---------------------------------------------------------
  await page.goto(`/app/companies/${company.id}`);
  await page.getByRole("tab", { name: "Hierarquia" }).click();
  await expect(page.getByText("Organograma")).toBeVisible();
  // O botão tem `aria-label` próprio ("Remover o vínculo de reporte de X"), que é o nome
  // acessível real — procurar por "Desvincular" (o texto visível) não o encontra.
  await expect(page.getByRole("button", { name: /Remover o vínculo de reporte/ }).first()).toBeVisible();
});
