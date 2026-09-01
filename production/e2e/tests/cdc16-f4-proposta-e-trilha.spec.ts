import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * F4 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — a PROPOSTA na tela do vendedor
 * e a TRILHA DE VALOR, com login real no Keycloak.
 *
 * A prova de execução mostra que a proposta chega e que a trilha grava. O que só a tela mostra é
 * se o vendedor CONSEGUE LER isso: de onde a proposta veio, que a aprovação já aconteceu do outro
 * lado, quais itens casaram com o catálogo — e, sobretudo, POR QUE o valor da oportunidade está
 * diferente do que ele digitou.
 *
 * A proposta entra pela PORTA DE MÁQUINA, com a chave real do par, e não por insert no banco: é o
 * mesmo caminho que o PreSales usa, e é o que garante que a tela lê o que a porta escreve.
 *
 * ⚠ O CI do CMCRM **não roda Playwright**. Este spec é prova de fase, executada à mão com a stack
 * de pé — mudar texto que ele afirma passa verde no CI sem prova nenhuma.
 */

const stamp = Date.now();
const adminEmail = `admin@cdc16-f4-e2e-${stamp}.test`;
const orgDisplayName = `CDC16 F4 E2E ${stamp}`;
const CODIGO = `SW24P-E2E-${stamp}`;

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

test("a proposta do Pre-Sales aparece na oportunidade, com origem, itens e a trilha que explica o valor", async ({
  page,
  request,
}) => {
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const portaBase = `${apiBase}/external/presales/v1`;
  const chave = chaveDoPar();

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC16 F4", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-44",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC16 F4" }],
    },
  });
  expect(bootstrap.ok()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  const token = await tokenDeAcesso(page);
  const auth = { Authorization: `Bearer ${token}` };

  // ---- 1. Produtos deixou de depender da integração (D37) --------------------------------------
  //
  // Antes de qualquer coisa, e numa organização RECÉM-CRIADA: nenhuma integração foi habilitada
  // aqui. Se o catálogo abrir, é porque o gate saiu de verdade.
  await page.goto("/app/products");
  await expect(page.getByText("Produtos e Propostas exigem a integração Pre-Sales")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Produtos", level: 1 })).toBeVisible();

  const produto = await request.post(`${apiBase}/products`, {
    headers: auth,
    data: {
      code: CODIGO,
      name: "Switch 24 portas PoE (catálogo do CRM)",
      unit: "un",
      referencePrice: 48000,
      currency: "BRL",
      status: "ativo",
    },
  });
  expect(produto.ok(), await produto.text()).toBeTruthy();

  const empresa = await request.post(`${apiBase}/companies`, {
    headers: auth,
    data: {
      name: `Indústria F4 ${stamp}`,
      legalName: `Indústria F4 ${stamp} S.A.`,
      taxId: "98.765.432/0001-88",
      sector: "Indústria",
      type: "prospect",
    },
  });
  expect(empresa.ok(), await empresa.text()).toBeTruthy();
  const companyId = (await empresa.json()).id as string;

  const oportunidade = await request.post(`${apiBase}/opportunities`, {
    headers: auth,
    data: { name: `Modernização de rede F4 ${stamp}`, companyId, value: 980000, currency: "BRL" },
  });
  expect(oportunidade.ok(), await oportunidade.text()).toBeTruthy();
  const opportunityId = (await oportunidade.json()).id as string;

  // ---- 2. A demanda nasce pelo caminho real do produto -----------------------------------------
  const envio = await request.post(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
    headers: auth,
    data: {
      sheet: {
        title: `Modernização de rede corporativa F4 ${stamp}`,
        vertical: "Indústria",
        description: "Substituição da rede MPLS por SD-WAN em 12 unidades.",
        deadline: "2026-09-30",
        proposal_validity_date: "2026-12-31",
        ai_orientation_mode: "Vendor-neutral",
      },
      objective: "Dimensionamento técnico e proposta comercial.",
      marginPercent: 22,
    },
  });
  expect(envio.ok(), await envio.text()).toBeTruthy();
  const demandRef = (await envio.json()).demandRef as string;

  // ---- 3. A proposta entra pela porta de máquina, com a chave real do par ----------------------
  const documento = Buffer.from(`PROPOSTA COMERCIAL E2E ${stamp}\n`, "utf-8");
  const sha256 = createHash("sha256").update(documento).digest("hex");

  const proposta = await request.post(`${portaBase}/demands/${demandRef}/proposals`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `e2e-f4-proposta-${stamp}` },
    data: {
      presales_proposal_id: `prop_e2e_${stamp}`,
      version: 1,
      status: "sent",
      proposal_type: "commercial",
      total_value: 1250000,
      currency: "BRL",
      valid_until: "2026-12-31",
      payment_terms: "30/60/90 dias",
      delivery_terms: "45 dias após o pedido",
      items: [
        {
          code: CODIGO,
          description: "Switch 24 portas PoE",
          quantity: 20,
          unit_price: 50000,
          discount_percent: 0,
          line_total: 1000000,
        },
        {
          code: "SERV-QUE-O-CRM-NAO-TEM",
          description: "Implantação e treinamento",
          quantity: 1,
          unit_price: 250000,
          discount_percent: 0,
          line_total: 250000,
        },
      ],
      approval: {
        approved_by: { name: "Marina Alves", presales_user_id: "u_marina" },
        approved_at: new Date().toISOString(),
        max_discount_percent: 35,
      },
      document: {
        filename: "proposta-v1.pdf",
        mime_type: "application/pdf",
        size_bytes: documento.length,
        sha256,
      },
      link: "https://192.168.3.166/projects/p_e2e",
    },
  });
  expect(proposta.status(), await proposta.text()).toBe(201);
  const corpoProposta = await proposta.json();
  expect(corpoProposta.items_matched).toBe(1);
  expect(corpoProposta.items_unmatched).toBe(1);
  expect(typeof corpoProposta.value_trail_entry_id).toBe("string");

  const upload = await request.put(
    `${portaBase}/demands/${demandRef}/proposals/1/document`,
    {
      headers: { "X-Pair-Key": chave, "Content-Type": "application/octet-stream" },
      data: documento,
    },
  );
  expect(upload.status(), await upload.text()).toBe(201);

  // ---- 4. A tela: a proposta, a origem e os itens ----------------------------------------------
  await page.goto(`/app/opportunities/${opportunityId}`);
  await page.getByRole("tab", { name: "Propostas" }).click();

  await expect(page.getByText("Pre-Sales", { exact: true }).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText(/Proposta v1/)).toBeVisible();
  // A proposta do Pre-Sales NÃO oferece os botões de mudar estado (D24): o CRM registra, não edita.
  await expect(page.getByRole("button", { name: "Marcar como aceita" })).toHaveCount(0);
  await expect(page.getByText(/o CRM a registra e não a edita nem a reaprova/)).toBeVisible();

  await page.getByRole("button", { name: "Ver origem e composição" }).click();
  const origem = page.getByTestId("proposta-origem-presales");
  await expect(origem).toBeVisible({ timeout: 15_000 });
  await expect(origem).toContainText("Veio do Pre-Sales");
  await expect(origem).toContainText("enviada ao cliente");
  // O carimbo da aprovação de lá, e a frase que diz que a alçada daqui não a reabre.
  await expect(origem).toContainText("Aprovada por Marina Alves");
  await expect(origem).toContainText("A alçada de desconto do CRM não reabre esta decisão");
  // O casamento de itens dito em número, e o item solto dito como legítimo.
  await expect(origem).toContainText("1 item casou");
  await expect(origem).toContainText("1 entrou solto");
  await expect(origem).toContainText("sha256 conferido");

  /*
   * A composição desenha de verdade, e não só a legenda.
   *
   * Esperar o `path.recharts-sector` existir é o que separa "a área do gráfico está lá" de "o
   * gráfico apareceu": a animação do recharts começa com raio zero, e a primeira captura desta
   * fase pegou o quadro zero — uma área vazia de 290px com a legenda embaixo, exatamente o
   * sintoma que o comentário do próprio `PieChart` descreve para outra causa. A asserção passava
   * mesmo assim, porque ela olhava o texto.
   */
  await expect(page.locator("path.recharts-sector").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("path.recharts-sector")).toHaveCount(2);
  // Os RÓTULOS de percentual só aparecem quando a animação termina — esperar por eles é o que
  // garante uma captura do gráfico PRONTO, e não de um quadro no meio do caminho. 80/20 é a
  // divisão real do valor (R$ 1,0M de switch e R$ 250 mil de serviço em R$ 1,25M).
  await expect(page.locator("svg").getByText("80%")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("svg").getByText("20%")).toBeVisible();
  // O item que NÃO casou aparece na legenda pelo código que trouxe, e não só pela descrição.
  await expect(page.getByText(/SERV-QUE-O-CRM-NAO-TEM/)).toBeVisible();

  // ---- 5. A tela: a trilha de valor explica o número que mudou --------------------------------
  await page.getByRole("tab", { name: "Visão geral" }).click();
  const trilha = page.getByTestId("trilha-de-valor");
  await expect(trilha).toBeVisible({ timeout: 20_000 });
  // De quanto para quanto, por extenso: é a mudança que a trilha existe para mostrar.
  await expect(trilha).toContainText("980.000,00");
  await expect(trilha).toContainText("1.250.000,00");
  await expect(trilha).toContainText("proposta do Pre-Sales");
  await expect(trilha).toContainText("Marina Alves");
  // E o card de Detalhes comerciais mostra o valor JÁ corrigido — a trilha explica esse número.
  await expect(page.getByText("Detalhes comerciais")).toBeVisible();

  // Viewport ALTA: neste shell o body não rola, quem rola é um container interno, e `fullPage`
  // sozinho captura só a viewport. A F3 pagou por isso com uma captura de 720px.
  await page.setViewportSize({ width: 1440, height: 2200 });
  await expect(trilha).toContainText("1.250.000,00");
  await page.screenshot({ path: "capturas-cdc16-f4/trilha-de-valor-1440.png", fullPage: true });

  await page.getByRole("tab", { name: "Propostas" }).click();
  await page.getByRole("button", { name: "Ver origem e composição" }).click();
  await expect(page.getByTestId("proposta-origem-presales")).toBeVisible();
  await expect(page.locator("svg").getByText("80%")).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: "capturas-cdc16-f4/proposta-do-presales-1440.png", fullPage: true });

  // ---- 6. O KPI que a trilha torna possível ----------------------------------------------------
  await page.goto("/app/reports?tab=estimativa-realidade");
  await expect(page.getByRole("tab", { name: "Estimativa × realidade" })).toBeVisible({
    timeout: 20_000,
  });
  // Uma organização recém-criada tem UM par: a estimativa da criação e a correção da proposta.
  await expect(page.getByText(/par medido|pares medidos/)).toBeVisible({ timeout: 20_000 });
  // Por PAPEL, e não por texto: "Por vendedor" também aparece na aba "Atividade por vendedor" e na
  // legenda acessível da tabela, e o seletor por texto casa os três.
  await expect(page.getByRole("heading", { name: "Por etapa do funil" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Por vendedor" })).toBeVisible();
  // A tabela tem linha de verdade: um KPI que renderiza o cabeçalho e nenhuma linha teria passado
  // nas duas asserções acima sem medir nada.
  await expect(page.getByRole("table").first().locator("tbody tr").first()).toBeVisible();
  await page.screenshot({ path: "capturas-cdc16-f4/kpi-estimativa-realidade-1440.png", fullPage: true });

  // ---- 7. 390 com RELOAD ----------------------------------------------------------------------
  // O shell decide o layout na montagem: trocar o viewport sem recarregar captura a página larga
  // espremida, e foi assim que a F1 quase deu por boa uma tabela cortada.
  await page.setViewportSize({ width: 390, height: 2000 });
  await page.goto(`/app/opportunities/${opportunityId}`);
  await page.getByRole("tab", { name: "Propostas" }).click();
  await expect(page.getByText(/Proposta v1/)).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: "capturas-cdc16-f4/proposta-do-presales-390.png", fullPage: true });
});
