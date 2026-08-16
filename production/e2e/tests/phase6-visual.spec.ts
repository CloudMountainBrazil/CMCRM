import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Capturas da Fase 6 para a crítica visual do §6.2 passo 1 — três telas, três larguras.
 *
 * O dado é semeado aqui de propósito: uma aba Inteligência sem risco nenhum e um Meu Dia sem
 * pendência não permitem julgar densidade, alinhamento nem o que acontece quando um rótulo é
 * longo — que é justamente o que a crítica visual precisa ver.
 *
 * ⚠ A altura é maior que a de um monitor real pelo motivo já registrado na Fase 5: o App Shell
 * rola por dentro (`<main>`), e `fullPage: true` só captura o scroll do documento.
 *
 * Além da captura, cada tela é validada de verdade (mesmo padrão de `phase1-visual.spec.ts` e
 * `phase4-visual.spec.ts`): resposta 2xx do bootstrap, rota final batendo com a esperada (o
 * `/app` redireciona para `/app/today` — sem essa checagem um redirect quebrado passava
 * despercebido) e um elemento-chave da tela visível antes do screenshot (doc 18 §2 Fase 3
 * item 6).
 */

const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
const OUT = "test-results/phase6-visual";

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

async function seed(request: APIRequestContext, token: string): Promise<{ companyId: string }> {
  const company = await request.post(`${apiBase}/companies`, {
    headers: authed(token),
    data: {
      name: `Distribuidora Nacional de Componentes Industriais ${stamp}`,
      taxId: "47.960.950/0001-21",
      sector: "Industria",
    },
  });
  const companyId = ((await company.json()) as { id: string }).id;

  // Oportunidades em estados diferentes: algumas sem próxima ação, uma vencida — é o que
  // popula riscos, foco do dia e fechamentos atrasados.
  const values = [180000, 95000, 42000, 12000];
  for (const [index, value] of values.entries()) {
    const opportunity = await request.post(`${apiBase}/opportunities`, {
      headers: authed(token),
      data: {
        name: `Fornecimento de componentes — lote ${index + 1}`,
        companyId,
        value,
      },
    });
    const opportunityId = ((await opportunity.json()) as { id: string }).id;
    if (index === 0) {
      await request.patch(`${apiBase}/opportunities/${opportunityId}`, {
        headers: authed(token),
        data: { expectedCloseDate: "2026-07-01", nextAction: null },
      });
    }
  }

  await request.post(`${apiBase}/tasks`, {
    headers: authed(token),
    data: {
      title: "Revisar contrato de fornecimento antes da renovação anual",
      companyId,
      dueAt: "2026-08-01T12:00:00.000Z",
    },
  });

  const period = { periodStart: "2026-08-01", periodEnd: "2026-08-31" };
  await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: { source: "pessoal", metricKey: "oportunidades_criadas", targetValue: 12, ...period },
  });
  await request.post(`${apiBase}/sales-targets`, {
    headers: authed(token),
    data: { metricKey: "receita_ganha", targetValue: 1500000, ...period },
  });

  return { companyId };
}

test.setTimeout(240_000);

test("capturas da Fase 6 em 3 breakpoints", async ({ page, request }) => {
  mkdirSync(OUT, { recursive: true });
  const adminEmail = `admin@fase6-visual-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Visual", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: `Visual Fase 6 ${stamp}`,
        razaoSocial: `Visual Fase 6 ${stamp} Ltda`,
        cnpj: "66.777.888/0001-99",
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
  const { companyId } = await seed(request, token);

  // `/app` redireciona para `/app/today` (rota-índice) — a expectedPath reflete o destino real.
  const screens: Array<{ slug: string; url: string; expectedPath: string; heading: string; isPageHeading?: boolean }> = [
    { slug: "meu-dia", url: "/app", expectedPath: "/app/today", heading: "Meu Dia", isPageHeading: true },
    { slug: "analise-ia", url: "/app/intelligence/ai-analysis", expectedPath: "/app/intelligence/ai-analysis", heading: "Análise de IA", isPageHeading: true },
    { slug: "inteligencia-conta", url: `/app/companies/${companyId}?tab=inteligencia`, expectedPath: `/app/companies/${companyId}`, heading: "Health score da conta" },
  ];

  for (const breakpoint of BREAKPOINTS) {
    await page.setViewportSize({ width: breakpoint.width, height: breakpoint.height });
    for (const screen of screens) {
      await page.goto(screen.url);
      await page.waitForLoadState("domcontentloaded");
      expect(page.url(), `rota inesperada para ${screen.slug}`).toContain(screen.expectedPath);
      if (screen.slug === "inteligencia-conta") {
        await page.getByRole("tab", { name: "Inteligência" }).click();
      }
      // Achado real ao rodar: `getByText("Meu Dia")` casava também com o link da
      // sidebar ("Meu Dia" sempre presente na navegação) — strict mode violation.
      // Telas com `<h1>` real usam `getByRole("heading", { exact: true })`; a aba de
      // Inteligência da conta usa o título de card real (não é `<h1>`), mantém getByText.
      if (screen.isPageHeading) {
        await expect(page.getByRole("heading", { name: screen.heading, exact: true })).toBeVisible({ timeout: 10_000 });
      } else {
        await expect(page.getByText(screen.heading)).toBeVisible();
      }
      await page.waitForLoadState("networkidle");
      await page.screenshot({
        path: `${OUT}/${screen.slug}-${breakpoint.label}.png`,
        fullPage: true,
      });
    }
  }
});
