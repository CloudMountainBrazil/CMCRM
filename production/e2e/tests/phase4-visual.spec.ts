import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Capturas da Fase 4 para a crítica visual do §6.2 passo 1 — em três larguras reais.
 *
 * Não é "renderizou, então está pronto": as imagens existem para olhar alinhamento, densidade e
 * consistência com o resto do produto. O que foi corrigido a partir delas está registrado no
 * relatório de fechamento da fase.
 *
 * Roda contra dado REAL (mesmo CNPJ e mesma credencial dos testes de aceite) — uma tela de
 * enriquecimento com dado inventado não serviria para julgar densidade de informação.
 */

const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
const econodataKey = process.env.ECONODATA_API_KEY ?? "";
const OUT = "test-results/phase4-visual";
const REAL_CNPJ = "47.960.950/0001-21";

const BREAKPOINTS = [
  { label: "1440", width: 1440, height: 900 },
  { label: "1024", width: 1024, height: 800 },
  { label: "390", width: 390, height: 844 },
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

async function bootstrapOrg(request: APIRequestContext) {
  const adminEmail = `admin@fase4-visual-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const response = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Visual", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: `Fase4 Visual ${stamp}`,
        razaoSocial: `Fase4 Visual ${stamp} Ltda`,
        cnpj: "55.666.777/0001-88",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Visual" }],
    },
  });
  expect(response.ok()).toBeTruthy();
  return { adminEmail, adminPassword };
}

test("capturas da Fase 4 em 1440, 1024 e 390", async ({ page, request }) => {
  test.skip(!econodataKey, "ECONODATA_API_KEY ausente — a tela sem dado real não serve de prova");
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });

  const { adminEmail, adminPassword } = await bootstrapOrg(request);
  await login(page, adminEmail, adminPassword);
  const token = await tokenFromBrowser(page);
  const headers = { Authorization: `Bearer ${token}`, "content-type": "application/json" };

  await request.put(`${apiBase}/integrations/catalog/econodata`, {
    headers,
    data: { enabled: true, values: { apiKey: econodataKey } },
  });
  const created = await request.post(`${apiBase}/companies`, {
    headers,
    data: { name: `Magazine Luiza Visual ${stamp}`, taxId: REAL_CNPJ, sector: "Varejo" },
  });
  const company = (await created.json()) as { id: string };
  await request.post(`${apiBase}/companies/${company.id}/enrichment/run`, { headers, data: {} });

  // Uma postura real, para o badge de Postura não aparecer vazio na captura.
  const peopleResponse = await request.get(`${apiBase}/people?companyId=${company.id}`, { headers });
  const people = (await peopleResponse.json()) as { id: string }[];
  if (people[0]) {
    await request.patch(`${apiBase}/people/${people[0].id}`, {
      headers,
      data: { stance: "promotor", influence: "alta", relationshipStrength: "forte" },
    });
  }

  for (const breakpoint of BREAKPOINTS) {
    await page.setViewportSize({ width: breakpoint.width, height: breakpoint.height });

    await page.goto(`/app/companies/${company.id}`);
    await expect(page.getByText("Dados enriquecidos")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${OUT}/ficha-visao-geral-${breakpoint.label}.png`,
      fullPage: true,
    });

    await page.getByRole("tab", { name: "Pessoas" }).click();
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `${OUT}/aba-pessoas-${breakpoint.label}.png`, fullPage: true });

    await page.getByRole("tab", { name: "Hierarquia" }).click();
    await expect(page.getByText("Organograma")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `${OUT}/aba-hierarquia-${breakpoint.label}.png`, fullPage: true });

    await page.goto("/app/companies");
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `${OUT}/lista-empresas-${breakpoint.label}.png`, fullPage: true });
  }
});
