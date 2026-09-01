import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * F14 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — capturas ANTES/DEPOIS do
 * redesenho visual da aba PreSales (barra de fase, timeline, formulário de envio, ícone da aba).
 * Mesma prática das fases anteriores: login real no Keycloak, cenário montado pela porta de
 * máquina e pela rota autenticada, nunca por insert no banco. Baseado em cdc16-f13-manual.spec.ts,
 * reduzido ao necessário para as capturas 02/03 (formulário e aba pareada com marcos).
 *
 * ⚠ O CI do CMCRM não roda Playwright. Este spec é prova de fase, executada à mão com a stack de
 * pé — não faz parte da suíte regular.
 */

const stamp = Date.now();
const adminEmail = `admin@cdc16-f14-e2e-${stamp}.test`;
const orgDisplayName = `CDC16 F14 E2E ${stamp}`;
const PASTA_DE_CAPTURAS = process.env.F14_CAPTURA_PASTA ?? "capturas-cdc16-f14-manual";

async function tokenDeAcesso(page: Page): Promise<string> {
  const accessToken = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(accessToken, "token de acesso ausente no sessionStorage após o login").toBeTruthy();
  return accessToken as string;
}

test.setTimeout(180_000);

test("capturas F14: aba PreSales redesenhada (barra de fase, timeline, formulário)", async ({
  page,
  request,
}) => {
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const portaBase = `${apiBase}/external/presales/v1`;
  const chave =
    process.env.PAIR_KEY_FILE_CONTENT ??
    (await import("node:fs")).readFileSync(
      process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`,
      "utf-8",
    ).trim();

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC16 F14", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "22.333.444/0001-77",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC16 F14" }],
    },
  });
  expect(bootstrap.ok(), await bootstrap.text()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  const token = await tokenDeAcesso(page);
  const auth = { Authorization: `Bearer ${token}` };

  const empresa = await request.post(`${apiBase}/companies`, {
    headers: auth,
    data: {
      name: `Indústria F14 ${stamp}`,
      legalName: `Indústria F14 ${stamp} S.A.`,
      taxId: "12.345.678/0001-22",
      sector: "Indústria",
      type: "prospect",
    },
  });
  expect(empresa.ok(), await empresa.text()).toBeTruthy();
  const companyId = (await empresa.json()).id as string;

  const oportunidade = await request.post(`${apiBase}/opportunities`, {
    headers: auth,
    data: {
      name: `Modernização do parque industrial ${stamp}`,
      companyId,
      value: 1_180_000,
      currency: "BRL",
    },
  });
  expect(oportunidade.ok(), await oportunidade.text()).toBeTruthy();
  const opportunityId = (await oportunidade.json()).id as string;

  await page.setViewportSize({ width: 1440, height: 1400 });

  // =================================================================================================
  // CAPTURA 01 — tira de abas da oportunidade (para ver o destaque visual da aba PreSales)
  // =================================================================================================
  await page.goto(`/app/opportunities/${opportunityId}`);
  await expect(page.getByRole("tab", { name: /PreSales/ })).toBeVisible({ timeout: 20_000 });
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/01-tira-de-abas.png`,
    fullPage: false,
    clip: { x: 0, y: 90, width: 1440, height: 60 },
  });

  // =================================================================================================
  // CAPTURA 02 — formulário "Enviar para pré-vendas"
  // =================================================================================================
  await page.getByRole("tab", { name: "PreSales" }).click();
  // F14 (2ª rodada do feedback do dono): o card "Integração com o PreSales" saiu da oportunidade —
  // mora agora em Administração → Integrações → PreSales (captura 04, abaixo). Aqui só resta o
  // botão, que só aparece no modo integrado (D07) — é a prova indireta de que o par está ativo.
  await expect(page.getByRole("button", { name: "Enviar para pré-vendas" })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Enviar para pré-vendas" }).click();
  const dialogo = page.getByRole("dialog", { name: "Enviar para pré-vendas" });
  await expect(dialogo).toBeVisible({ timeout: 15_000 });
  await dialogo.getByLabel("Título").fill(`Modernização do parque industrial ${stamp}`);
  await dialogo.getByLabel("Vertical").fill("Indústria");
  await dialogo.getByLabel("Prazo de entrega").fill("2026-10-31");
  await dialogo.getByLabel("Validade da proposta").fill("2026-12-31");
  await dialogo
    .getByLabel("Descrição")
    .fill("Troca de CLPs e supervisório de duas linhas de produção, com integração ao MES.");
  await dialogo
    .getByLabel("O que você precisa da pré-venda")
    .fill("Dimensionamento técnico e proposta comercial.");
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/02-formulario-envio-presales.png`,
    fullPage: false,
  });
  await page.keyboard.press("Escape");
  await expect(dialogo).toBeHidden();

  // ---- Envio real, pela rota autenticada (a mesma que o botão chama) ----------------------------
  const envio = await request.post(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
    headers: auth,
    data: {
      sheet: {
        title: `Modernização do parque industrial ${stamp}`,
        vertical: "Indústria",
        description: "Troca de CLPs e supervisório de duas linhas de produção, com integração ao MES.",
        deadline: "2026-10-31",
        proposal_validity_date: "2026-12-31",
        ai_orientation_mode: "Vendor-neutral",
      },
      objective: "Dimensionamento técnico e proposta comercial.",
      marginPercent: 20,
    },
  });
  expect(envio.ok(), await envio.text()).toBeTruthy();
  const demandRef = (await envio.json()).demandRef as string;

  await expect
    .poll(
      async () => {
        const r = await request.get(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
          headers: auth,
        });
        const l = (await r.json()) as Array<{ deliveryStatus: string }>;
        return l[0]?.deliveryStatus ?? "";
      },
      { timeout: 90_000, intervals: [2000], message: "a demanda não chegou a ser entregue ao PreSales" },
    )
    .toBe("entregue");

  // ---- Eventos/marcos, pela porta de máquina — para a barra de fase e a timeline ter conteúdo real
  let relogio = Date.now();
  async function empurrar(corpo: Record<string, unknown>) {
    relogio += 1000;
    const r = await request.post(`${portaBase}/demands/${demandRef}/events`, {
      headers: { "X-Pair-Key": chave, "Idempotency-Key": `f14-e2e-${stamp}-${relogio}` },
      data: { ...corpo, occurred_at: new Date(relogio).toISOString() },
    });
    expect(r.status(), await r.text()).toBe(202);
  }
  await empurrar({
    event: "assigned",
    is_milestone: true,
    actor: { name: "Marina Alves", presales_user_id: "u_marina" },
    elapsed: { since_sent_seconds: 480 },
  });
  await empurrar({
    event: "in_analysis",
    is_milestone: true,
    actor: { name: "Marina Alves", presales_user_id: "u_marina" },
    elapsed: { since_sent_seconds: 5100, since_assigned_seconds: 4620 },
  });
  await empurrar({
    event: "pricing_ready",
    is_milestone: true,
    actor: { name: "Marina Alves" },
    note: "Precificação v1 pronta, com desconto de linha aprovado.",
  });

  // =================================================================================================
  // CAPTURA 03 — a aba PreSales pareada: barra de fase (marcos) + timeline detalhada
  // =================================================================================================
  await page.setViewportSize({ width: 1440, height: 2000 });
  await page.reload();
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByTestId("presales-barra-de-fase")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Em análise", { exact: true }).first()).toBeVisible();
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/03-oportunidade-aba-presales-pareado.png`,
    fullPage: true,
  });

  // =================================================================================================
  // CAPTURA 04 — Administração → Integrações → PreSales: o card relocado (2ª rodada do feedback)
  // =================================================================================================
  await page.goto("/app/admin/integrations");
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByText("Integrado", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/04-admin-integracoes-presales.png`,
    fullPage: false,
  });
});
