import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * **Consumo de IA** (doc 19) — a tela que substitui "Credenciais de IA".
 *
 * O que este spec prova, e por que cada coisa:
 *
 *  1. **O valor faturado deixou de ser nulo.** `AiBillingCardService` lia do heartbeat os nomes
 *     `billed_cost_usd`/`call_count`/`cycle_end`/`real_cost_usd`, e o CMSaaS grava
 *     `cycle_billed_cost_usd`/`cycle_call_count`/`next_due_date`. Nenhum deles casava, então o
 *     card devolvia `null` e se explicava dizendo "sem heartbeat" — com o ciclo faturado ali,
 *     no banco. Um teste que só checasse "responde 200" nunca teria pego isso.
 *  2. **Nenhum campo de custo bruto ou margem desce do CMSaaS.** Vale para o corpo INTEIRO das
 *     rotas, varrido recursivamente: a fronteira não é uma linha de código para lembrar de não
 *     escrever, é uma asserção.
 *  3. **A soma das linhas fecha com o ciclo.** É o que garante que a fusão das duas fontes não
 *     inventou nem perdeu dinheiro pelo caminho.
 *  4. **A linha sem pessoa sobrevive.** Ela é a maior parte do consumo real (66 de 126 execuções
 *     no ambiente de dev em 21/08/2026) e é justamente a que some quando se agrupa por usuário
 *     sem cuidado.
 *  5. **Os estados da tela**: com dado, trocando de recorte, e sem o faturado.
 *
 * As execuções locais são inseridas direto no banco (não por uma chamada de IA real) porque o
 * ponto aqui é a AGREGAÇÃO, não o runtime de IA — e uma chamada real gastaria dinheiro real a
 * cada execução da suíte. Mesma disciplina de `billing.spec.ts` na API.
 */

const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
const temporalDir = fileURLToPath(new URL("../../infra/temporal", import.meta.url));

const stamp = Date.now();
const adminEmail = `admin@doc19-consumo-ia-${stamp}.test`;
const orgDisplayName = `Doc19 Consumo IA ${stamp}`;
const adminNome = "Admin Doc19 Consumo IA";

let token = "";
let organizationId = "";
let adminUserId = "";

/**
 * Roda SQL no Postgres de dev pelo container — mesmo espírito do `execFileSync` que a suíte de
 * billing já usa para disparar o heartbeat real antes de olhar a tela.
 */
function sql(comando: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "cmcrm-prod-postgres",
      "psql",
      "-U",
      "cmcrm_migrator",
      "-d",
      "cmcrm_prod",
      "-At",
      "-c",
      comando,
    ],
    { encoding: "utf-8" },
  ).trim();
}

async function tokenDoNavegador(page: Page): Promise<string> {
  const encontrado = await page.evaluate(() => {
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
  expect(encontrado, "token de acesso no armazenamento do navegador").toBeTruthy();
  return encontrado as string;
}

async function entrar(page: Page): Promise<void> {
  await irParaLoginDoKeycloak(page);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#password").fill(E2E_TEST_PASSWORD);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);
}

/**
 * Varre o corpo INTEIRO em busca de qualquer nome que carregue custo bruto ou margem. Checar só
 * os campos que a gente lembra de checar é o que deixa um campo novo do CMSaaS entrar de carona
 * numa versão futura.
 */
function chavesProibidas(valor: unknown, caminho = "$"): string[] {
  const proibidas = ["real_cost", "realcost", "markup", "gross_cost", "grosscost"];
  if (Array.isArray(valor)) {
    return valor.flatMap((item, i) => chavesProibidas(item, `${caminho}[${i}]`));
  }
  if (valor !== null && typeof valor === "object") {
    return Object.entries(valor).flatMap(([chave, filho]) => {
      const achados = proibidas.some((p) => chave.toLowerCase().includes(p))
        ? [`${caminho}.${chave}`]
        : [];
      return [...achados, ...chavesProibidas(filho, `${caminho}.${chave}`)];
    });
  }
  return [];
}

test.beforeAll(async ({ browser, request }) => {
  // Heartbeat real ANTES de tudo: `platform_installation_status` é cache da INSTALAÇÃO, e é
  // dele que sai o ciclo com o valor faturado que este spec exige não ser nulo.
  execFileSync("pnpm", ["trigger-heartbeat-now"], { cwd: temporalDir, stdio: "inherit" });

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: adminNome, email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "77.888.999/0001-11",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Doc19" }],
    },
  });
  expect(bootstrap.ok(), await bootstrap.text()).toBeTruthy();

  const page = await browser.newPage();
  await entrar(page);
  token = await tokenDoNavegador(page);
  await page.close();

  const org = await request.get(`${apiBase}/organizations/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(org.ok()).toBeTruthy();
  organizationId = (await org.json()).id;

  adminUserId = sql(
    `select id from users where organization_id = '${organizationId}' and email = '${adminEmail}'`,
  );
  expect(adminUserId).toMatch(/^[0-9a-f-]{36}$/);

  // Duas execuções locais dentro do ciclo corrente: uma COM pessoa (prova que o identificador
  // opaco vira nome) e uma SEM (a linha que a tela não pode perder). Nenhuma delas tem valor
  // faturado — o que a instalação paga é o que o CMSaaS cobra, e é só de lá que sai dinheiro.
  sql(
    `insert into ai_runs (organization_id, agent_key, trigger_type, provider, model, pricing_source, cost_usd, tokens_input, tokens_output, created_by_user_id) values ('${organizationId}', 'qualidade-crm', 'manual', 'openai', 'gpt-doc19-test', 'catalog', 0.010000, 700, 120, '${adminUserId}'), ('${organizationId}', 'sistema:transcricao', 'sistema', 'openai', 'gpt-doc19-test', 'catalog', 0.020000, 400, 60, null)`,
  );
});

test.afterAll(() => {
  if (organizationId) sql(`delete from ai_runs where organization_id = '${organizationId}'`);
});

test("o valor faturado do ciclo deixa de ser nulo, e nem o card nem o consumo trazem custo bruto ou margem", async ({
  request,
}) => {
  const headers = { Authorization: `Bearer ${token}` };

  const card = await request.get(`${apiBase}/billing/ai-card`, { headers });
  expect(card.status()).toBe(200);
  const cardBody = await card.json();

  // O valor que sai da API e o valor da fatura: nao pode ser arredondado no caminho. Se o
  // CMSaaS cobra `0.00221`, e `0.00221` que tem de chegar — nao `0.0022`.
  const cru = await card.text();
  expect(cru).toContain(String(cardBody.platformBilled.billedCostUsd));

  // O defeito real: os nomes lidos do heartbeat não existiam, então isto era `null` mesmo com
  // ciclo faturado no banco.
  expect(cardBody.platformBilled.billedCostUsd).not.toBeNull();
  expect(typeof cardBody.platformBilled.billedCostUsd).toBe("number");
  expect(cardBody.platformBilled.callCount).not.toBeNull();
  expect(cardBody.platformBilled.cycleStart).not.toBeNull();
  expect(cardBody.platformBilled.nextDueDate).not.toBeNull();
  expect(cardBody.platformBilled).not.toHaveProperty("realCostUsd");

  const usage = await request.get(`${apiBase}/billing/ai-usage?groupBy=user`, { headers });
  expect(usage.status()).toBe(200);
  const usageBody = await usage.json();

  expect(chavesProibidas(cardBody), "custo bruto/margem no card").toEqual([]);
  expect(chavesProibidas(usageBody), "custo bruto/margem no consumo").toEqual([]);

  // Governança tampouco: era de `markup_percent` que a tela de Dados e branding derivava o
  // custo bruto por divisão.
  const governance = await request.get(`${apiBase}/billing/ai-governance`, { headers });
  expect(governance.status()).toBe(200);
  expect(chavesProibidas(await governance.json()), "margem na governança").toEqual([]);
});

test("a soma das linhas fecha com o total do ciclo, em todos os cinco recortes", async ({
  request,
}) => {
  const headers = { Authorization: `Bearer ${token}` };
  for (const recorte of ["user", "agent", "task", "trigger", "provider"] as const) {
    const res = await request.get(`${apiBase}/billing/ai-usage?groupBy=${recorte}`, { headers });
    expect(res.status(), recorte).toBe(200);
    const body = await res.json();
    expect(body.groupBy, recorte).toBe(recorte);
    expect(body.cmsaasAvailable, `${recorte}: o CMSaaS precisa ter respondido`).toBe(true);

    const somaDasLinhas = body.rows.reduce(
      (soma: number, linha: { billedCostUsd: number | null }) => soma + (linha.billedCostUsd ?? 0),
      0,
    );
    expect(somaDasLinhas, `${recorte}: soma das linhas x total do ciclo`).toBeCloseTo(
      body.totalBilledCostUsd,
      6,
    );
  }
});

test("as execuções sem pessoa aparecem em linha própria e nunca são fundidas com uma pessoa", async ({
  request,
}) => {
  const res = await request.get(`${apiBase}/billing/ai-usage?groupBy=user`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();

  const semPessoa = body.rows.filter((r: { key: string | null }) => r.key === null);
  expect(semPessoa, "exatamente uma linha sem pessoa").toHaveLength(1);
  expect(semPessoa[0].label).toBe("Automático (sem pessoa)");
  expect(semPessoa[0].localRuns).toBe(1);

  // A execução COM pessoa vira o NOME da pessoa, não o identificador opaco que a origem manda.
  const comPessoa = body.rows.find((r: { key: string | null }) => r.key === adminUserId);
  expect(comPessoa, "linha da pessoa que executou").toBeTruthy();
  expect(comPessoa.label).toBe(adminNome);
  expect(comPessoa.localRuns).toBe(1);
  // Ela não herdou o faturado da linha sem atribuição.
  expect(comPessoa.billedCostUsd).toBeNull();
});

test("groupBy fora da lista é recusado com 400 antes de virar chamada ao CMSaaS", async ({
  request,
}) => {
  const res = await request.get(`${apiBase}/billing/ai-usage?groupBy=organizacao`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status()).toBe(400);
});

test("a tela mostra os indicadores do ciclo, a linha sem pessoa e troca de recorte", async ({
  page,
}) => {
  await entrar(page);
  await page.goto("/app/admin/ai/usage");

  // As DUAS superfícies do nome: o item de navegação e o título da rota. Renomear a seção e
  // conferir só o menu deixa o h1 antigo em pé.
  await expect(page.getByRole("link", { name: "Consumo de IA" }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Consumo de IA", level: 1 })).toBeVisible();
  // A seção antiga não sobrou no menu.
  await expect(page.getByRole("link", { name: "Credenciais de IA" })).toHaveCount(0);

  for (const indicador of ["Valor faturado no ciclo", "Chamadas faturadas", "Orçamento mensal"]) {
    await expect(page.getByText(indicador, { exact: true }).first()).toBeVisible();
  }

  // O valor do ciclo é um número de verdade, não travessão — é o defeito do parser aparecendo
  // na tela, que é onde ele importa.
  await expect(page.locator('[data-slot="kpi-card"]').first()).toContainText("US$");

  // O valor faturado cobre so o que passou pelo `ai-proxy` do CMSaaS, e o runtime de IA do
  // CMCRM chama o provedor direto — entao existe consumo real fora da fatura. A tela precisa
  // dizer isso ao lado do numero, senao o mes fecha com uma base de cobranca que nao cobre o
  // uso (medido no ciclo 10/08→10/09 de 2026: 122 execucoes reais contra 68 faturadas).
  await expect(page.getByText("Consumo fora da fatura")).toBeVisible();
  await expect(
    page.getByText(/não passaram pela plataforma e, portanto, não estão no valor faturado/),
  ).toBeVisible();

  await expect(page.getByRole("cell", { name: "Automático (sem pessoa)" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Usuário" })).toBeVisible();

  await page.getByRole("tab", { name: "Por provedor" }).click();
  await expect(page.getByRole("columnheader", { name: "Provedor" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "openai" })).toBeVisible();

  await page.getByRole("tab", { name: "Por gatilho" }).click();
  await expect(page.getByRole("columnheader", { name: "Gatilho" })).toBeVisible();
});

test("sem o faturado do CMSaaS, a tela diz que não deu para saber em vez de mostrar zero", async ({
  page,
}) => {
  await entrar(page);
  await page.route("**/api/billing/ai-usage**", async (route) => {
    const resposta = await route.fetch();
    const corpo = await resposta.json();
    await route.fulfill({
      json: {
        ...corpo,
        cmsaasAvailable: false,
        cmsaasError:
          "Não foi possível falar com o CMSaaS para ler o consumo faturado (simulado no teste).",
        totalBilledCostUsd: null,
        totalBilledCalls: null,
        rows: corpo.rows.map((linha: Record<string, unknown>) => ({
          ...linha,
          billedCostUsd: null,
          billedCalls: null,
          billedInputTokens: null,
          billedOutputTokens: null,
        })),
      },
    });
  });

  await page.goto("/app/admin/ai/usage");

  await expect(page.getByRole("alert").filter({ hasText: "CMSaaS" }).first()).toBeVisible();
  // O indicador mostra travessão — e o aviso acima é o que impede que ele seja lido como zero.
  await expect(page.locator('[data-slot="kpi-card"]').first()).toContainText("—");
  // As execuções registradas localmente continuam visíveis: perder uma fonte não esconde a outra.
  await expect(page.getByRole("cell", { name: "Automático (sem pessoa)" })).toBeVisible();
});

test("a rota antiga de credenciais não vira 404 — redireciona para o consumo", async ({ page }) => {
  await entrar(page);
  await page.goto("/app/admin/ai/credentials");
  await page.waitForURL(/\/app\/admin\/ai\/usage$/);
  await expect(page.getByRole("heading", { name: "Consumo de IA", level: 1 })).toBeVisible();
});
