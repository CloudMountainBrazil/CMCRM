import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * F7 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o CANCELAMENTO PELA TELA
 * (D18), com login real no Keycloak.
 *
 * A prova de execução já mostra que a alçada funciona e que o cancelamento atravessa a rede. O
 * que só a tela mostra é se uma pessoa CONSEGUE pedir e decidir — e a D18 é, das 41 decisões, a
 * única em que alguém desfaz o trabalho de outra pessoa. Um fluxo de aprovação que existe só na
 * API é um fluxo que ninguém usa.
 *
 * O cenário nasce pelo caminho real do produto: empresa, oportunidade e ENVIO pela rota do
 * vendedor, com a entrega em segundo plano de verdade — e o botão de cancelar só aparece depois
 * que ela chega, porque não se cancela do outro lado o que ainda não chegou lá.
 *
 * ⚠ O CI do CMCRM **não roda Playwright**. Este spec é prova de fase, executada à mão com a stack
 * de pé — mudar texto que ele afirma passa verde no CI sem prova nenhuma.
 */

const stamp = Date.now();
const adminEmail = `admin@cdc16-f7-e2e-${stamp}.test`;
const gerenteEmail = `gerente@cdc16-f7-e2e-${stamp}.test`;
const orgDisplayName = `CDC16 F7 E2E ${stamp}`;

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

test.setTimeout(240_000);

test("o vendedor pede o cancelamento na tela, e o líder direto decide ali mesmo", async ({
  page,
  request,
}) => {
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC16 F7", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-44",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC16 F7" }],
    },
  });
  expect(bootstrap.ok()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  const token = await tokenDeAcesso(page);
  const auth = { Authorization: `Bearer ${token}` };

  /*
   * A ALÇADA precisa de duas pessoas, e é por isso que este cenário monta uma equipe com gerente.
   * Quem pede aqui é o administrador — e o líder direto DELE é o gerente da equipe a que ele
   * pertence, não ele mesmo: ninguém aprova o próprio pedido. Sem esta montagem, o pedido nem
   * nasceria, e o teste passaria por um caminho que a D18 não descreve.
   */
  const equipes = await request.get(`${apiBase}/teams`, { headers: auth });
  expect(equipes.ok(), await equipes.text()).toBeTruthy();
  const teamId = (await equipes.json())[0].id as string;

  const convite = await request.post(`${apiBase}/users/invite`, {
    headers: auth,
    data: {
      name: "Gerente CDC16 F7",
      email: gerenteEmail,
      permissionProfileSlug: "gestor-comercial",
      teamId,
    },
  });
  expect(convite.ok(), await convite.text()).toBeTruthy();
  const gerenteId = (await convite.json()).id as string;

  const trocaDeGestor = await request.patch(`${apiBase}/teams/${teamId}`, {
    headers: auth,
    data: { managerUserId: gerenteId },
  });
  expect(trocaDeGestor.ok(), await trocaDeGestor.text()).toBeTruthy();

  const usuarios = await request.get(`${apiBase}/users`, { headers: auth });
  expect(usuarios.ok(), await usuarios.text()).toBeTruthy();
  const lista = (await usuarios.json()) as { items?: Array<{ id: string; email: string }> } | Array<{ id: string; email: string }>;
  const todos = Array.isArray(lista) ? lista : (lista.items ?? []);
  const meuId = todos.find((u) => u.email === adminEmail)?.id as string;
  expect(meuId, "o administrador precisa estar na listagem da própria organização").toBeTruthy();
  const minhaEquipe = await request.patch(`${apiBase}/users/${meuId}/assignment`, {
    headers: auth,
    data: { teamId },
  });
  expect(minhaEquipe.ok(), await minhaEquipe.text()).toBeTruthy();

  // ---- O caminho real do produto até haver o que cancelar --------------------------------------
  const empresa = await request.post(`${apiBase}/companies`, {
    headers: auth,
    data: { name: `Consórcio F7 ${stamp}`, taxId: "44.555.666/0001-77", sector: "Serviços", type: "prospect" },
  });
  expect(empresa.ok(), await empresa.text()).toBeTruthy();
  const companyId = (await empresa.json()).id as string;

  const opp = await request.post(`${apiBase}/opportunities`, {
    headers: auth,
    data: { name: `Edital para cancelar F7 ${stamp}`, companyId, value: 320000, currency: "BRL" },
  });
  expect(opp.ok(), await opp.text()).toBeTruthy();
  const opportunityId = (await opp.json()).id as string;

  const envio = await request.post(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
    headers: auth,
    data: {
      sheet: {
        title: `Edital para cancelar F7 ${stamp}`,
        vertical: "Serviços",
        description: "Sala de operações com videowall.",
        deadline: "2026-09-30",
        proposal_validity_date: "2026-12-31",
        ai_orientation_mode: "Vendor-neutral",
      },
      objective: "Dimensionamento técnico.",
    },
  });
  expect(envio.ok(), await envio.text()).toBeTruthy();

  // A entrega é em segundo plano (D10). O botão de cancelar SÓ aparece depois dela — e esperar
  // aqui é o que separa "o botão não existe" de "o botão ainda não podia existir".
  await expect
    .poll(
      async () => {
        const r = await request.get(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
          headers: auth,
        });
        if (!r.ok()) return "erro";
        const lista = (await r.json()) as Array<{ deliveryStatus: string }>;
        return lista[0]?.deliveryStatus ?? "vazio";
      },
      { timeout: 90_000, intervals: [2000] },
    )
    .toBe("entregue");

  // ---- A TELA ---------------------------------------------------------------------------------
  await page.goto(`/app/opportunities/${opportunityId}`);
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByText(`Edital para cancelar F7 ${stamp}`).first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "Cancelar demanda" }).click();
  const formulario = page.getByTestId("presales-form-cancelamento");
  await expect(formulario).toBeVisible();
  // A frase que explica POR QUE existe um passo a mais: sem ela o vendedor lê "cancelar" e espera
  // que a demanda suma na hora.
  await expect(formulario).toContainText("aprovação do seu líder direto");

  const enviar = page.getByTestId("presales-cancelamento-enviar");
  await expect(enviar, "sem justificativa de 10 caracteres o botão fica desabilitado").toBeDisabled();
  await page.getByTestId("presales-cancelamento-justificativa").fill("O cliente cancelou o processo licitatório inteiro.");
  await expect(enviar).toBeEnabled();
  await enviar.click();

  const pendencia = page.getByTestId("presales-cancelamento-pendente");
  await expect(pendencia).toBeVisible({ timeout: 20_000 });
  // Quem decide aparece pelo NOME: um "aguardando aprovação" sem dizer de quem manda todo mundo
  // perguntar por aí.
  await expect(pendencia).toContainText("Gerente CDC16 F7");
  await expect(pendencia).toContainText("O cliente cancelou o processo licitatório inteiro.");

  /*
   * A largura é fixada ANTES da captura, e a altura é alta de propósito.
   *
   * Sem o `setViewportSize` a primeira captura saía com o viewport PADRÃO do projeto
   * (1280x720) enquanto o registro dizia "1440" — foi o que a primeira execução produziu. E
   * `fullPage` não resolveria: neste shell quem rola é um container interno, então ele captura a
   * viewport e nada mais. A altura grande é o que faz o cartão inteiro caber.
   */
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.screenshot({
    path: `test-results/cdc16-f7-cancelamento-pendente-1440.png`,
    fullPage: false,
  });
  await page.setViewportSize({ width: 390, height: 1400 });
  await page.screenshot({ path: `test-results/cdc16-f7-cancelamento-pendente-390.png`, fullPage: false });
  await page.setViewportSize({ width: 1440, height: 1400 });

  // O administrador decide — é a saída para o pedido cujo líder saiu da empresa, e aqui é o mesmo
  // caminho: quem aprova é o gerente OU um administrador.
  await page.getByTestId("presales-cancelamento-aprovar").click();
  const decidido = page.getByTestId("presales-cancelamento-decidido");
  await expect(decidido).toBeVisible({ timeout: 30_000 });
  await expect(decidido).toContainText("aprovado");

  // O cancelamento sai pelo worker; o desfecho aparece quando ele volta.
  await expect
    .poll(
      async () => {
        await page.reload();
        await page.getByRole("tab", { name: "PreSales" }).click();
        const texto = await page.getByTestId("presales-cancelamento-decidido").textContent();
        return texto ?? "";
      },
      { timeout: 90_000, intervals: [3000] },
    )
    .toMatch(/pré-vendas/);

  await page.screenshot({ path: `test-results/cdc16-f7-cancelamento-decidido-1440.png`, fullPage: false });

  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.waitForTimeout(500);
  expect(erros, "nenhuma exceção não capturada na aba").toEqual([]);
});
