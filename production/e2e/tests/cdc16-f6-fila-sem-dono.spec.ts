import "dotenv/config";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * F6 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — a FILA DE OPORTUNIDADES SEM
 * DONO (D13, ADR 0014 §2.10), com login real no Keycloak.
 *
 * A prova de execução mostra que a oportunidade nasce sem dono e que a resposta diz isso. O que
 * só a tela mostra é se alguém do comercial CONSEGUE ADOTÁ-LA — e sem isso "sem dono" não seria
 * um estado, seria uma oportunidade perdida dentro do banco.
 *
 * O cenário entra pela PORTA DE MÁQUINA, com a chave real do par, e não por insert: é o mesmo
 * caminho que o PreSales usa, e é o que garante que a tela lê o que a porta escreve.
 *
 * ⚠ O CI do CMCRM **não roda Playwright**. Este spec é prova de fase, executada à mão com a stack
 * de pé — mudar texto que ele afirma passa verde no CI sem prova nenhuma.
 */

const stamp = Date.now();
const adminEmail = `admin@cdc16-f6-e2e-${stamp}.test`;
const orgDisplayName = `CDC16 F6 E2E ${stamp}`;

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

test.setTimeout(180_000);

test("o comercial vê a oportunidade que o pré-vendas criou sem dono, e a adota pela tela", async ({
  page,
  request,
}) => {
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const portaBase = `${apiBase}/external/presales/v1`;
  const chave = chaveDoPar();

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC16 F6", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-44",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC16 F6" }],
    },
  });
  expect(bootstrap.ok()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  const token = await tokenDeAcesso(page);
  const auth = { Authorization: `Bearer ${token}` };

  const orgResposta = await request.get(`${apiBase}/organizations/me`, { headers: auth });
  expect(orgResposta.ok(), await orgResposta.text()).toBeTruthy();
  const orgId = (await orgResposta.json()).id as string;
  expect(orgId, "a organização recém-criada precisa ser identificável").toBeTruthy();

  /*
   * A organização nova ainda NÃO exerceu o par, e a porta a recusa — que é a decisão de segurança
   * desta fase funcionando. Uma demanda enviada pelo caminho principal é o que a torna alcançável,
   * e é a ordem que o §6.1 do plano já descrevia: o secundário é a exceção, não o começo.
   */
  const semDemanda = await request.post(`${portaBase}/companies`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `f6-e2e-cedo-${stamp}`, "X-Crm-Organization-Id": orgId },
    data: { name: "Cedo demais" },
  });
  expect(semDemanda.status(), await semDemanda.text()).toBe(403);

  // O caminho PRINCIPAL, que é o que torna a organização conhecida do par.
  const empresaDoVendedor = await request.post(`${apiBase}/companies`, {
    headers: auth,
    data: { name: `Consórcio F6 ${stamp}`, taxId: "44.555.666/0001-77", sector: "Serviços", type: "prospect" },
  });
  expect(empresaDoVendedor.ok(), await empresaDoVendedor.text()).toBeTruthy();
  const companyId = (await empresaDoVendedor.json()).id as string;

  const opp = await request.post(`${apiBase}/opportunities`, {
    headers: auth,
    data: { name: `Oportunidade do vendedor F6 ${stamp}`, companyId, value: 100000, currency: "BRL" },
  });
  expect(opp.ok(), await opp.text()).toBeTruthy();
  const opportunityId = (await opp.json()).id as string;

  const envio = await request.post(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
    headers: auth,
    data: {
      sheet: {
        title: `Edital do vendedor F6 ${stamp}`,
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

  // Agora a organização é alcançável pelo caminho secundário.
  const empresaDoPresales = await request.post(`${portaBase}/companies`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `f6-e2e-emp-${stamp}`, "X-Crm-Organization-Id": orgId },
    data: {
      name: `Prefeitura do edital F6 ${stamp}`,
      tax_id: "05570714000159",
      sector: "Administração Pública",
    },
  });
  expect(empresaDoPresales.status(), await empresaDoPresales.text()).toBe(201);
  const idEmpresaNova = (await empresaDoPresales.json()).crm_company_id as string;

  const oportunidadeSemDono = await request.post(`${portaBase}/opportunities`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `f6-e2e-opp-${stamp}`, "X-Crm-Organization-Id": orgId },
    data: {
      crm_company_id: idEmpresaNova,
      name: `Edital que o pré-vendas subiu F6 ${stamp}`,
      presales_project_id: `p-f6-e2e-${stamp}`,
      value: 480000,
      expected_close_date: "2026-12-15",
      created_by: { name: "Marina do Pré-vendas" },
    },
  });
  expect(oportunidadeSemDono.status(), await oportunidadeSemDono.text()).toBe(201);
  const corpo = await oportunidadeSemDono.json();
  expect(corpo.unassigned, "a empresa nova não tem dono, então a oportunidade nasce sem dono (D13)").toBe(true);
  expect(corpo.demand_ref, "a demanda espelho dá endereço ao retorno").toBeTruthy();

  // ---- A TELA -----------------------------------------------------------------------------------
  await page.goto("/app/opportunities/sem-dono");
  await expect(page.getByRole("heading", { name: "Oportunidades sem dono" })).toBeVisible();

  const linha = page.getByRole("row", { name: new RegExp(`Edital que o pré-vendas subiu F6 ${stamp}`) });
  await expect(linha).toBeVisible({ timeout: 20_000 });
  // O emblema é o que separa "veio do pré-vendas" de "cadastro esquecido pela metade" — as duas
  // espécies convivem nesta fila e pedem conversas diferentes.
  await expect(linha.getByText("Pre-Sales")).toBeVisible();
  await expect(linha.getByText(`Prefeitura do edital F6 ${stamp}`)).toBeVisible();

  /*
   * A oportunidade que o VENDEDOR criou tem dono (ele mesmo, não — `owner_user_id` fica nulo se
   * ele não se atribuir; então ela pode aparecer). O que a fila NÃO pode conter é a demanda: esta
   * tela é de oportunidades, e uma demanda entrando aqui seria o objeto errado.
   */
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: "capturas-cdc16-f6/fila-sem-dono-1440.png", fullPage: true });

  // Adotar: o select de responsável e o botão.
  await linha.getByRole("combobox").click();
  await page.getByRole("option", { name: "Admin CDC16 F6" }).click();
  await linha.getByRole("button", { name: "Atribuir" }).click();

  // A linha SAI da fila — é assim que se sabe que a adoção pegou, e não pelo botão ter piscado.
  await expect(linha).toHaveCount(0, { timeout: 20_000 });

  const conferir = await request.get(`${apiBase}/opportunities/${corpo.crm_opportunity_id}`, {
    headers: auth,
  });
  expect(conferir.ok()).toBeTruthy();
  const depois = await conferir.json();
  expect(depois.ownerUserId, "adotar pela tela grava o dono de verdade").toBeTruthy();

  await page.screenshot({ path: "capturas-cdc16-f6/fila-sem-dono-depois-1440.png", fullPage: true });

  await page.setViewportSize({ width: 390, height: 1600 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: "capturas-cdc16-f6/fila-sem-dono-390.png", fullPage: true });
});
