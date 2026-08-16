import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 5 do plano de produção (doc 14 §2) — os **cinco critérios de aceite**, de ponta a ponta,
 * contra a instância real (HTTPS, Keycloak real, Postgres real).
 *
 * | Critério do §2 | Teste |
 * |---|---|
 * | Menu sem itens duplicados; cada item leva ao lugar certo | 1 |
 * | Criar oportunidade de renovação a coloca no pipeline de renovação automaticamente | 2 |
 * | Meta de reuniões e de taxa de vitória convivem com meta de receita, cada uma apurada — incluindo uma "menor é melhor" | 3 |
 * | Cascata soma e sinaliza o não distribuído | 4 |
 * | "Qualidade dos dados" abre na aba certa, com severidade e ação em lote funcionando | 5 |
 *
 * Cada organização é criada do zero pelo bootstrap real, então nenhum teste depende de dado
 * deixado por outro — e o pipeline "Vendas Diretas" já nasce marcado como `nova_venda`
 * (seed do bootstrap, migration 0052).
 */

const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";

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

async function createCompany(request: APIRequestContext, token: string, name: string) {
  const response = await request.post(`${apiBase}/companies`, {
    headers: authed(token),
    data: { name, taxId: "47.960.950/0001-21", sector: "Varejo" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as { id: string };
}

test("1. o menu não tem itens duplicados e cada item leva ao lugar certo", async ({
  page,
  request,
}) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase5-nav");
  await login(page, adminEmail, adminPassword);

  // Antes desta fase, "Oportunidades" e "Pipeline" apontavam para o MESMO path, e
  // "Pipeline em risco"/"Qualidade dos dados" para `/app/reports` sem aba nenhuma.
  const nav = page.getByRole("navigation", { name: "Navegação principal" });

  await nav.getByRole("link", { name: "Pipeline", exact: true }).click();
  await page.waitForURL(/\/app\/pipeline$/);
  await expect(page.getByRole("heading", { name: "Pipeline", level: 1 })).toBeVisible();

  await nav.getByRole("link", { name: "Oportunidades" }).click();
  await page.waitForURL(/\/app\/opportunities$/);

  // O critério "cada item leva ao lugar certo": a aba TEM de vir selecionada.
  await nav.getByRole("link", { name: "Pipeline em risco" }).click();
  await page.waitForURL(/tab=pipeline-risco/);
  await expect(page.getByRole("tab", { name: "Pipeline em risco" })).toHaveAttribute(
    "data-state",
    "active",
  );

  await nav.getByRole("link", { name: "Qualidade dos dados" }).click();
  await page.waitForURL(/tab=qualidade-dados/);
  await expect(page.getByRole("tab", { name: "Qualidade dos dados" })).toHaveAttribute(
    "data-state",
    "active",
  );

  // E "Relatórios" (sem aba) não pode ficar aceso junto com os dois de aba.
  await expect(nav.getByRole("link", { name: "Relatórios" })).not.toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("2. oportunidade de renovação cai no pipeline de renovação automaticamente", async ({
  page,
  request,
}) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase5-tipo");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);

  // Estado inicial real: só o pipeline padrão, que o bootstrap marcou como `nova_venda`.
  const before = await request.get(`${apiBase}/pipelines`, { headers: authed(token) });
  const initialPipelines = (await before.json()) as Array<{
    id: string;
    name: string;
    dealType: string | null;
    isDefault: boolean;
  }>;
  expect(initialPipelines).toHaveLength(1);
  expect(initialPipelines[0]!.dealType).toBe("nova_venda");

  const company = await createCompany(request, token, `Empresa Renovação ${stamp}`);

  // Antes de existir um pipeline de renovação, a renovação cai no padrão — e isso é o
  // comportamento declarado, não um bug: o teste prova os DOIS lados.
  const fallback = await request.post(`${apiBase}/opportunities`, {
    headers: authed(token),
    data: { name: `Renovação sem funil ${stamp}`, companyId: company.id, dealType: "renovacao" },
  });
  expect(fallback.ok(), await fallback.text()).toBeTruthy();
  const fallbackBody = (await fallback.json()) as { pipelineId: string; dealType: string };
  expect(fallbackBody.dealType).toBe("renovacao");
  expect(fallbackBody.pipelineId).toBe(initialPipelines[0]!.id);

  // Agora o admin cria o funil de renovação e o marca como destino do tipo.
  const created = await request.post(`${apiBase}/pipelines`, {
    headers: authed(token),
    data: { name: "Renovações", dealType: "renovacao" },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const renewalPipeline = (await created.json()) as { id: string };

  const stage = await request.post(`${apiBase}/pipelines/${renewalPipeline.id}/stages`, {
    headers: authed(token),
    data: { name: "Contato de renovação", type: "aberta" },
  });
  expect(stage.ok(), await stage.text()).toBeTruthy();

  // O critério do §2, literalmente: criar uma renovação a coloca no pipeline de renovação.
  const routed = await request.post(`${apiBase}/opportunities`, {
    headers: authed(token),
    data: { name: `Renovação roteada ${stamp}`, companyId: company.id, dealType: "renovacao" },
  });
  expect(routed.ok(), await routed.text()).toBeTruthy();
  const routedBody = (await routed.json()) as { id: string; pipelineId: string };
  expect(routedBody.pipelineId).toBe(renewalPipeline.id);

  // E uma nova venda continua indo para o funil de nova venda.
  const newSale = await request.post(`${apiBase}/opportunities`, {
    headers: authed(token),
    data: { name: `Nova venda ${stamp}`, companyId: company.id, dealType: "nova_venda" },
  });
  const newSaleBody = (await newSale.json()) as { pipelineId: string };
  expect(newSaleBody.pipelineId).toBe(initialPipelines[0]!.id);

  // Dois pipelines não podem disputar o mesmo tipo — o destino tem de ser determinístico.
  const conflict = await request.post(`${apiBase}/pipelines`, {
    headers: authed(token),
    data: { name: "Outro funil de renovação", dealType: "renovacao" },
  });
  expect(conflict.status()).toBe(409);

  // A oportunidade que caiu no funil errado (fallback) é movida por AÇÃO EXPLÍCITA, e a
  // movimentação grava histórico de etapa como qualquer outra.
  const fallbackId = (fallbackBody as unknown as { id: string }).id;
  const reroute = await request.post(`${apiBase}/opportunities/${fallbackId}/reroute`, {
    headers: authed(token),
    data: {},
  });
  expect(reroute.ok(), await reroute.text()).toBeTruthy();
  expect(((await reroute.json()) as { pipelineId: string }).pipelineId).toBe(renewalPipeline.id);
});

test("3. metas de métricas diferentes convivem, incluindo uma 'menor é melhor'", async ({
  page,
  request,
}) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase5-metas");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);

  const usersResponse = await request.get(`${apiBase}/users`, { headers: authed(token) });
  const users = (await usersResponse.json()) as Array<{ id: string; name: string }>;
  const seller = users[0]!;

  const period = { periodStart: "2026-08-01", periodEnd: "2026-08-31" };
  const created: Array<{ metricKey: string; id: string }> = [];
  for (const meta of [
    { metricKey: "receita_ganha", targetValue: 500000 },
    { metricKey: "reunioes_realizadas", targetValue: 20 },
    { metricKey: "taxa_vitoria", targetValue: 60 },
    // A métrica que o §2 exige explicitamente: menor é melhor.
    { metricKey: "ciclo_venda_dias", targetValue: 30 },
  ]) {
    const response = await request.post(`${apiBase}/sales-targets`, {
      headers: authed(token),
      data: { userId: seller.id, ...period, ...meta },
    });
    expect(response.ok(), `${meta.metricKey}: ${await response.text()}`).toBeTruthy();
    const body = (await response.json()) as { id: string; direction: string; unit: string };
    created.push({ metricKey: meta.metricKey, id: body.id });
    // A direção vem do catálogo, não do que o cliente mandou.
    if (meta.metricKey === "ciclo_venda_dias") {
      expect(body.direction).toBe("menor_melhor");
      expect(body.unit).toBe("days");
    }
  }
  expect(created).toHaveLength(4);

  const progress = await request.get(`${apiBase}/analytics/forecast`, { headers: authed(token) });
  expect(progress.ok()).toBeTruthy();
  const rows = (await progress.json()) as Array<{
    metricKey: string;
    unit: string;
    direction: string;
    targetValue: number;
    actualValue: number | null;
    status: string;
  }>;
  expect(rows).toHaveLength(4);

  const revenue = rows.find((row) => row.metricKey === "receita_ganha")!;
  expect(revenue.unit).toBe("BRL");
  // Organização nova: nenhuma venda fechada ainda, e a apuração diz 0 (que é um fato), não null.
  expect(revenue.actualValue).toBe(0);

  const cycle = rows.find((row) => row.metricKey === "ciclo_venda_dias")!;
  expect(cycle.direction).toBe("menor_melhor");
  // Sem nenhuma venda ganha não há ciclo médio: "sem dado" é a resposta honesta, não zero
  // (zero dia de ciclo seria a melhor marca possível — o oposto da verdade).
  expect(cycle.actualValue).toBeNull();
  expect(cycle.status).toBe("sem_dado");

  const meetings = rows.find((row) => row.metricKey === "reunioes_realizadas")!;
  expect(meetings.unit).toBe("count");

  // A tela mostra as quatro na aba certa.
  await page.goto("/app/reports?tab=metas-forecast");
  await expect(page.getByRole("tab", { name: "Metas e forecast" })).toHaveAttribute(
    "data-state",
    "active",
  );
  await expect(page.getByText("Ciclo de venda").first()).toBeVisible();
  await expect(page.getByText("menor é melhor").first()).toBeVisible();
});

test("4. cascata soma as metas filhas e sinaliza o que falta alocar", async ({ page, request }) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase5-cascata");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);

  const usersResponse = await request.get(`${apiBase}/users`, { headers: authed(token) });
  const users = (await usersResponse.json()) as Array<{ id: string }>;
  const teamsResponse = await request.get(`${apiBase}/teams`, { headers: authed(token) });
  const teams = (await teamsResponse.json()) as Array<{ id: string }>;
  const period = { periodStart: "2026-08-01", periodEnd: "2026-08-31" };

  // Topo da cascata: a organização inteira (alvo sem vendedor e sem equipe).
  const orgTarget = await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: { metricKey: "receita_ganha", targetValue: 1000000, ...period },
  });
  expect(orgTarget.ok(), await orgTarget.text()).toBeTruthy();
  const orgTargetId = ((await orgTarget.json()) as { id: string }).id;

  const teamTarget = await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: {
      teamId: teams[0]!.id,
      metricKey: "receita_ganha",
      targetValue: 600000,
      parentTargetId: orgTargetId,
      ...period,
    },
  });
  expect(teamTarget.ok(), await teamTarget.text()).toBeTruthy();

  await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: {
      userId: users[0]!.id,
      metricKey: "receita_ganha",
      targetValue: 250000,
      parentTargetId: orgTargetId,
      ...period,
    },
  });

  const progress = await request.get(`${apiBase}/analytics/forecast`, { headers: authed(token) });
  expect(progress.ok(), `forecast falhou: ${await progress.text()}`).toBeTruthy();
  const rows = (await progress.json()) as Array<{
    id: string;
    targetType: string;
    allocatedToChildren: number | null;
    unallocated: number | null;
    overAllocated: boolean;
    childrenCount: number;
  }>;
  const org = rows.find((row) => row.id === orgTargetId)!;
  expect(org.targetType).toBe("organizacao");
  expect(org.childrenCount).toBe(2);
  expect(org.allocatedToChildren).toBe(850000);
  expect(org.unallocated).toBe(150000);
  expect(org.overAllocated).toBe(false);

  // Métrica NÃO somável não finge somar: taxa de vitória de duas equipes não é a do time.
  const winRateParent = await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: { metricKey: "taxa_vitoria", targetValue: 60, ...period },
  });
  const winRateParentId = ((await winRateParent.json()) as { id: string }).id;
  await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: {
      teamId: teams[0]!.id,
      metricKey: "taxa_vitoria",
      targetValue: 55,
      parentTargetId: winRateParentId,
      ...period,
    },
  });
  const second = await request.get(`${apiBase}/analytics/forecast`, { headers: authed(token) });
  const winRateRow = ((await second.json()) as typeof rows).find(
    (row) => row.id === winRateParentId,
  )!;
  expect(winRateRow.childrenCount).toBe(1);
  expect(winRateRow.allocatedToChildren).toBeNull();
  expect(winRateRow.unallocated).toBeNull();

  await page.goto("/app/reports?tab=metas-forecast");
  await expect(page.getByText("a alocar").first()).toBeVisible();
  await expect(page.getByText("não somável").first()).toBeVisible();
});

test("5. 'Qualidade dos dados' abre na aba certa, com severidade e ação em lote real", async ({
  page,
  request,
}) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase5-qualidade");
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);

  const company = await createCompany(request, token, `Empresa Qualidade ${stamp}`);
  const created: string[] = [];
  for (let index = 0; index < 3; index += 1) {
    const response = await request.post(`${apiBase}/opportunities`, {
      headers: authed(token),
      data: { name: `Sem próxima ação ${index} ${stamp}`, companyId: company.id, value: 40000 },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    created.push(((await response.json()) as { id: string }).id);
  }

  const quality = await request.get(`${apiBase}/analytics/data-quality`, {
    headers: authed(token),
  });
  const body = (await quality.json()) as {
    groups: Array<{ kind: string; severity: string; count: number; financialImpact: number }>;
    totalFinancialImpact: number;
  };
  const semAcao = body.groups.find((group) => group.kind === "oportunidade_sem_proxima_acao")!;
  expect(semAcao.count).toBe(3);
  expect(semAcao.severity).toBe("medio");
  // Impacto financeiro real, somado do valor das oportunidades — não um rótulo.
  expect(semAcao.financialImpact).toBe(120000);

  // Ação em lote real: cria uma tarefa por oportunidade, passando pelo serviço dono.
  const bulk = await request.post(`${apiBase}/analytics/bulk-action`, {
    headers: authed(token),
    data: {
      action: "criar_tarefa",
      entity: "opportunity",
      entityIds: created,
      taskTitle: `Definir próxima ação ${stamp}`,
    },
  });
  expect(bulk.ok(), await bulk.text()).toBeTruthy();
  const bulkBody = (await bulk.json()) as { requested: number; succeeded: number; failed: number };
  expect(bulkBody.requested).toBe(3);
  expect(bulkBody.succeeded).toBe(3);
  expect(bulkBody.failed).toBe(0);

  const tasks = await request.get(`${apiBase}/tasks`, { headers: authed(token) });
  const taskList = (await tasks.json()) as Array<{ title: string; opportunityId: string | null }>;
  const criadas = taskList.filter((task) => task.title === `Definir próxima ação ${stamp}`);
  expect(criadas).toHaveLength(3);
  expect(new Set(criadas.map((task) => task.opportunityId)).size).toBe(3);

  // Lote com um id inexistente reporta a falha em vez de mentir sucesso.
  const partial = await request.post(`${apiBase}/analytics/bulk-action`, {
    headers: authed(token),
    data: {
      action: "criar_tarefa",
      entity: "opportunity",
      entityIds: [created[0]!, "00000000-0000-4000-8000-000000000000"],
      taskTitle: `Lote parcial ${stamp}`,
    },
  });
  const partialBody = (await partial.json()) as { succeeded: number; failed: number };
  expect(partialBody.succeeded).toBe(1);
  expect(partialBody.failed).toBe(1);

  // A tela: item de menu abre a aba certa e mostra severidade.
  await page.goto("/app/reports?tab=qualidade-dados");
  await expect(page.getByRole("tab", { name: "Qualidade dos dados" })).toHaveAttribute(
    "data-state",
    "active",
  );
  await expect(page.getByText("Oportunidade sem próxima ação").first()).toBeVisible();
  await expect(page.getByText("Impacto:").first()).toBeVisible();
});
