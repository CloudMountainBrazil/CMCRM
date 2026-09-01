import "dotenv/config";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * F12 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o CANAL DE PUSH da aba
 * PreSales, provado pela tela real, com login real no Keycloak.
 *
 * O que este spec prova, e por que é diferente de `cdc16-f3-painel.spec.ts`: aquele prova que o
 * painel MOSTRA o estado certo depois de um `page.goto`. Este prova que a aba ATUALIZA SOZINHA,
 * numa aba já aberta, sem reload — que é exatamente o ponto cego que a F8 mediu: o polling antigo
 * desligava quando a entrega terminava, e era depois disso (assumir, analisar, propor) que o
 * trabalho técnico acontecia. A demanda deste teste só recebe o evento "ao vivo" DEPOIS de já
 * estar `entregue` — o estado em que o polling antigo já teria parado de escutar.
 *
 * Os eventos entram pela PORTA DE MÁQUINA, com a chave real do par — nunca por insert no banco e
 * nunca chamando a função de domínio direto (lição já paga na F3: isso pula o gancho da rota).
 *
 * ⚠ O CI do CMCRM não roda Playwright. Este spec é prova de fase, executada à mão com a stack de
 * pé.
 */

const stamp = Date.now();
const adminEmail = `admin@cdc16-f12-e2e-${stamp}.test`;
const orgDisplayName = `CDC16 F12 E2E ${stamp}`;

function chaveDoPar(): string {
  const caminho = process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`;
  return readFileSync(caminho, "utf-8").trim();
}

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

test("a aba PreSales atualiza sozinha quando um evento chega depois da entrega, sem reload", async ({
  page,
  request,
}) => {
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const portaBase = `${apiBase}/external/presales/v1`;
  const chave = chaveDoPar();

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC16 F12", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-55",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC16 F12" }],
    },
  });
  expect(bootstrap.ok()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  const token = await tokenDeAcesso(page);
  const auth = { Authorization: `Bearer ${token}` };

  const empresa = await request.post(`${apiBase}/companies`, {
    headers: auth,
    data: {
      name: `Indústria F12 ${stamp}`,
      legalName: `Indústria F12 ${stamp} S.A.`,
      taxId: "98.765.432/0001-99",
      sector: "Indústria",
      type: "prospect",
    },
  });
  expect(empresa.ok(), await empresa.text()).toBeTruthy();
  const companyId = (await empresa.json()).id as string;

  const oportunidade = await request.post(`${apiBase}/opportunities`, {
    headers: auth,
    data: { name: `Canal vivo ${stamp}`, companyId, value: 540000, currency: "BRL" },
  });
  expect(oportunidade.ok(), await oportunidade.text()).toBeTruthy();
  const opportunityId = (await oportunidade.json()).id as string;

  // ---- 1. A demanda nasce e é entregue — o estado em que o polling antigo já teria desligado --
  const envio = await request.post(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
    headers: auth,
    data: {
      sheet: {
        title: `Canal vivo ${stamp}`,
        vertical: "Indústria",
        description: "Cenário do canal de push: nada acontece antes da entrega.",
        deadline: "2026-10-15",
        proposal_validity_date: "2026-12-31",
        ai_orientation_mode: "Vendor-neutral",
      },
      objective: "Provar o canal de push.",
      marginPercent: 18,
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
        const lista = (await r.json()) as Array<{ deliveryStatus: string }>;
        return lista[0]?.deliveryStatus ?? "";
      },
      { timeout: 60_000, message: "a demanda não chegou a ser entregue ao PreSales" },
    )
    .toBe("entregue");

  // ---- 2. A ABA JÁ ABERTA, no estado pós-entrega — nenhum evento de ciclo ainda ----------------
  await page.goto(`/app/opportunities/${opportunityId}`);
  await page.getByRole("tab", { name: "PreSales" }).click();
  // "Na fila, sem dono" aparece duas vezes de propósito: o badge do cartão (já existia desde a
  // F1) e o badge novo da FaseBar (F12) — os dois lendo o mesmo `remoteStatus`, cada um no seu
  // lugar. `.first()` desambigua sem perder a asserção real.
  await expect(page.getByText("Na fila, sem dono").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Assumida", { exact: true })).not.toBeVisible();

  // ---- 3. SÓ AGORA, com a página aberta e sem reload, o evento chega pela porta de máquina -----
  const antesDoEvento = Date.now();
  const disparo1 = await request.post(`${portaBase}/demands/${demandRef}/events`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `e2e-f12-assumir-${stamp}` },
    data: {
      event: "assigned",
      is_milestone: true,
      actor: { name: "Bruno Terra", presales_user_id: "u_bruno" },
      occurred_at: new Date().toISOString(),
      elapsed: { since_sent_seconds: 300 },
    },
  });
  expect(disparo1.status(), await disparo1.text()).toBe(202);

  // Sem `page.reload()` em nenhum ponto até aqui: se este texto aparecer, foi o canal de push que
  // trouxe, não a navegação.
  await expect(page.getByText("Assumida", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  const tempoAteAtualizar1 = Date.now() - antesDoEvento;

  // ---- 4. Um segundo evento, para provar que o canal continua vivo (não foi sorte de uma vez) --
  const antesDoEvento2 = Date.now();
  const disparo2 = await request.post(`${portaBase}/demands/${demandRef}/events`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `e2e-f12-analise-${stamp}` },
    data: {
      event: "in_analysis",
      is_milestone: true,
      actor: { name: "Bruno Terra", presales_user_id: "u_bruno" },
      occurred_at: new Date().toISOString(),
      elapsed: { since_sent_seconds: 900, since_assigned_seconds: 600 },
    },
  });
  expect(disparo2.status(), await disparo2.text()).toBe(202);

  await expect(page.getByText("Em análise", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  const tempoAteAtualizar2 = Date.now() - antesDoEvento2;

  console.log(
    `cdc16 F12: tempo até o DOM atualizar depois do evento — 1º evento ${tempoAteAtualizar1}ms, 2º evento ${tempoAteAtualizar2}ms`,
  );

  // ---- 5. Captura — a mesma prática das fases anteriores (viewport alta, não só fullPage) -------
  await page.setViewportSize({ width: 1440, height: 1400 });
  await expect(page.getByText("Em análise", { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: "capturas-cdc16-f12/canal-vivo-1440.png", fullPage: true });

  await page.setViewportSize({ width: 390, height: 1600 });
  await page.reload();
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByText("Em análise", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: "capturas-cdc16-f12/canal-vivo-390.png", fullPage: true });
});
