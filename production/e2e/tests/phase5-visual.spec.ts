import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Capturas da Fase 5 para a crítica visual do §6.2 passo 1 — em três larguras reais.
 *
 * As telas são montadas com dado REAL criado aqui (oportunidades em etapas diferentes, metas de
 * métricas diferentes, problemas de qualidade), porque uma tela vazia não permite julgar
 * densidade, alinhamento de números à direita, nem o que acontece quando um rótulo é longo.
 *
 * Além da captura, cada tela é validada de verdade (mesmo padrão de `phase1-visual.spec.ts` e
 * `phase4-visual.spec.ts`): resposta 2xx do bootstrap, rota final batendo com a esperada e um
 * elemento-chave da tela visível antes do screenshot — sem isso, o teste sempre "passava"
 * mesmo com a tela quebrada (doc 18 §2 Fase 3 item 6).
 */

const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
const OUT = "test-results/phase5-visual";

/**
 * ⚠ A altura é deliberadamente maior que a de um monitor real. O App Shell tem scroll INTERNO
 * (o `<main>` rola, não o documento), e `fullPage: true` só captura o scroll do documento — a
 * primeira rodada de capturas mostrou apenas o topo de cada tela e teria feito a "crítica
 * visual" julgar o que não viu. A largura é o que importa para responsividade; a altura extra
 * só existe para a captura conter a página inteira.
 */
const BREAKPOINTS = [
  { label: "1440", width: 1440, height: 2600 },
  { label: "1024", width: 1024, height: 2600 },
  { label: "390", width: 390, height: 2600 },
];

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

async function seed(request: APIRequestContext, token: string) {
  const company = await request.post(`${apiBase}/companies`, {
    headers: authed(token),
    data: { name: `Indústria Visual ${stamp}`, taxId: "47.960.950/0001-21", sector: "Varejo" },
  });
  const companyId = ((await company.json()) as { id: string }).id;

  const pipelines = await request.get(`${apiBase}/pipelines`, { headers: authed(token) });
  const pipeline = ((await pipelines.json()) as Array<{ id: string; stages: Array<{ id: string; type: string; order: number }> }>)[0]!;
  const openStages = pipeline.stages.filter((stage) => stage.type === "aberta").sort((a, b) => a.order - b.order);

  const users = await request.get(`${apiBase}/users`, { headers: authed(token) });
  const owner = ((await users.json()) as Array<{ id: string }>)[0]!;

  // Oportunidades em etapas diferentes, com e sem próxima ação, com e sem responsável — é o que
  // faz a tela mostrar severidades diferentes em vez de uma coluna monótona.
  const specs = [
    { name: "Renovação anual da plataforma de faturamento", value: 480000, stage: 0, nextAction: "Enviar proposta", owner: true },
    { name: "Expansão de licenças — unidade Nordeste", value: 320000, stage: 1, nextAction: null, owner: true },
    { name: "Projeto de migração de dados", value: 155000, stage: 1, nextAction: null, owner: false },
    { name: "Contrato de suporte premium", value: 92000, stage: 2, nextAction: "Reunião técnica", owner: true },
    { name: "Piloto de automação comercial", value: 47000, stage: 0, nextAction: null, owner: true },
  ];
  for (const spec of specs) {
    const created = await request.post(`${apiBase}/opportunities`, {
      headers: authed(token),
      data: {
        name: `${spec.name}`,
        companyId,
        value: spec.value,
        probability: 40,
        expectedCloseDate: "2026-09-30",
        ...(spec.nextAction ? { nextAction: spec.nextAction } : {}),
        ...(spec.owner ? { ownerUserId: owner.id } : {}),
      },
    });
    const opportunityId = ((await created.json()) as { id: string }).id;
    // Movimenta de verdade para gerar histórico de transição — é o que alimenta tempo por etapa.
    for (let index = 1; index <= spec.stage; index += 1) {
      await request.patch(`${apiBase}/opportunities/${opportunityId}/stage`, {
        headers: authed(token),
        data: {
          stageId: openStages[index]!.id,
          nextAction: "Acompanhar",
          expectedCloseDate: "2026-09-30",
        },
      });
    }
  }

  const teams = await request.get(`${apiBase}/teams`, { headers: authed(token) });
  const team = ((await teams.json()) as Array<{ id: string }>)[0]!;
  const period = { periodStart: "2026-08-01", periodEnd: "2026-08-31" };
  const orgTarget = await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: { metricKey: "receita_ganha", targetValue: 1500000, ...period },
  });
  const orgTargetId = ((await orgTarget.json()) as { id: string }).id;
  await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: { teamId: team.id, metricKey: "receita_ganha", targetValue: 900000, parentTargetId: orgTargetId, ...period },
  });
  for (const meta of [
    { metricKey: "reunioes_realizadas", targetValue: 24 },
    { metricKey: "taxa_vitoria", targetValue: 55 },
    { metricKey: "ciclo_venda_dias", targetValue: 30 },
    { metricKey: "tempo_resposta_horas", targetValue: 4 },
  ]) {
    await request.post(`${apiBase}/sales-targets`, {
      headers: authed(token),
      data: { userId: owner.id, ...period, ...meta },
    });
  }
  // Meta pessoal, para a seção própria não aparecer vazia na captura.
  await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: { source: "pessoal", metricKey: "oportunidades_criadas", targetValue: 12, ...period },
  });
}

// 15 telas × 3 larguras contra a instância real, com seed de dado antes: o teto padrão de 30s
// do Playwright é para um caso de uso, não para uma sessão de capturas.
test.setTimeout(240_000);

test("capturas da Fase 5 em 3 breakpoints", async ({ page, request }) => {
  mkdirSync(OUT, { recursive: true });
  const adminEmail = `admin@fase5-visual-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Visual", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: `Visual Fase 5 ${stamp}`,
        razaoSocial: `Visual Fase 5 ${stamp} Ltda`,
        cnpj: "55.666.777/0001-88",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Comercial" }],
    },
  });
  const bootstrapBody = await bootstrap.text();
  expect(bootstrap.ok(), bootstrapBody).toBeTruthy();

  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);
  await seed(request, token);

  // Elemento-chave e rota final esperada de cada tela — sem isso o teste tirava screenshot de
  // qualquer coisa (erro 404, redirect errado, painel quebrado) e passava do mesmo jeito.
  const screens: Array<{ slug: string; url: string; expectedPath: string; heading?: string; text?: string }> = [
    { slug: "pipeline", url: "/app/pipeline", expectedPath: "/app/pipeline", heading: "Pipeline" },
    { slug: "risco", url: "/app/reports?tab=pipeline-risco", expectedPath: "/app/reports", text: "Negócios em risco" },
    { slug: "qualidade", url: "/app/reports?tab=qualidade-dados", expectedPath: "/app/reports", text: "Problemas encontrados" },
    { slug: "metas", url: "/app/reports?tab=metas-forecast", expectedPath: "/app/reports", text: "Metas em quatro grupos" },
    { slug: "admin-pipelines", url: "/app/admin/pipelines", expectedPath: "/app/admin/pipelines", heading: "Pipelines e etapas" },
  ];

  for (const breakpoint of BREAKPOINTS) {
    await page.setViewportSize({ width: breakpoint.width, height: breakpoint.height });
    for (const screen of screens) {
      await page.goto(screen.url);
      await page.waitForLoadState("domcontentloaded");
      expect(page.url(), `rota inesperada para ${screen.slug}`).toContain(screen.expectedPath);
      if (screen.heading) {
        // `exact: true`: achado real ao rodar — o nome "Pipeline" sem exact casava
        // também com os h2 "Comparação entre pipelines" e "Análise de IA do pipeline"
        // (accessible name é substring case-insensitive por padrão), violando strict mode.
        await expect(page.getByRole("heading", { name: screen.heading, exact: true })).toBeVisible();
      } else {
        await expect(page.getByText(screen.text!)).toBeVisible();
      }
      await page.waitForLoadState("networkidle");
      await page.screenshot({
        path: `${OUT}/${screen.slug}-${breakpoint.label}.png`,
        fullPage: true,
      });
    }
  }
});
