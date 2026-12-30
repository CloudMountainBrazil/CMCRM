import "dotenv/config";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { primeiroAcesso } from "./helpers/login.js";
import { obterAccessToken } from "./helpers/sessao.js";
import { anexarArquivoEnviavel, confirmacaoDoEnvio } from "./helpers/presales.js";

/**
 * F3 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o PAINEL e a TIMELINE na aba
 * PreSales da oportunidade, pela tela real, com login real no Keycloak.
 *
 * A prova de execução (`infra/temporal/scripts/cdc16-f3-prova.ts` e a etapa do PreSales) mostra
 * que os eventos chegam e que o estado muda. O que só a tela mostra é se o vendedor CONSEGUE LER
 * isso — e as fases anteriores desta frente já pagaram para aprender que capturar é o que revela
 * uma tabela cortada por `overflow-hidden` ou uma lista que só aparece rolando.
 *
 * Os eventos entram pela PORTA DE MÁQUINA, com a chave real do par, e não por um insert no banco:
 * é o mesmo caminho que o PreSales usa, e é o que garante que a tela está lendo o que a porta
 * escreve.
 *
 * ⚠ O CI do CMCRM **não roda Playwright**. Este spec é prova de fase, executada à mão com a stack
 * de pé — mudar texto que ele afirma passa verde no CI sem prova nenhuma.
 */

const stamp = Date.now();
const adminEmail = `admin@cdc16-f3-e2e-${stamp}.test`;
const orgDisplayName = `CDC16 F3 E2E ${stamp}`;

function chaveDoPar(): string {
  const caminho = process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`;
  return readFileSync(caminho, "utf-8").trim();
}

async function tokenDeAcesso(page: Page): Promise<string> {
  const accessToken = await obterAccessToken(page);
  expect(accessToken, "token de acesso ausente no sessionStorage após o login").toBeTruthy();
  return accessToken as string;
}

test("o painel do projeto e a timeline aparecem na oportunidade conforme os eventos chegam", async ({
  page,
  request,
}) => {
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const portaBase = `${apiBase}/external/presales/v1`;
  const chave = chaveDoPar();

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC16 F3", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-44",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC16 F3" }],
    },
  });
  expect(bootstrap.ok()).toBeTruthy();

  await primeiroAcesso(page, adminEmail, E2E_TEST_PASSWORD);
  const token = await tokenDeAcesso(page);
  const auth = { Authorization: `Bearer ${token}` };

  const empresa = await request.post(`${apiBase}/companies`, {
    headers: auth,
    data: {
      name: `Indústria F3 ${stamp}`,
      legalName: `Indústria F3 ${stamp} S.A.`,
      taxId: "98.765.432/0001-98",
      sector: "Indústria",
      type: "prospect",
    },
  });
  expect(empresa.ok(), await empresa.text()).toBeTruthy();
  const companyId = (await empresa.json()).id as string;

  const oportunidade = await request.post(`${apiBase}/opportunities`, {
    headers: auth,
    data: { name: `Modernização de rede ${stamp}`, companyId, value: 980000, currency: "BRL" },
  });
  expect(oportunidade.ok(), await oportunidade.text()).toBeTruthy();
  const opportunityId = (await oportunidade.json()).id as string;

  // ---- 1. A demanda nasce pelo caminho real do produto, com um arquivo marcado ---------------
  const anexo = await anexarArquivoEnviavel(
    request,
    apiBase,
    auth,
    opportunityId,
    `termo-de-referencia-${stamp}.txt`,
    "Termo de referência: substituição da rede MPLS por SD-WAN em 12 unidades.",
  );
  const envio = await request.post(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
    headers: auth,
    data: {
      ...confirmacaoDoEnvio(0, [anexo.id], { [anexo.id]: anexo.sha256 }),
      sheet: {
        title: `Modernização de rede corporativa ${stamp}`,
        vertical: "Indústria",
        description: "Substituição da rede MPLS por SD-WAN em 12 unidades, com gestão centralizada.",
        deadline: "2026-09-30",
        proposal_validity_date: "2026-12-31",
        ai_orientation_mode: "Vendor-neutral",
      },
      objective: "Dimensionamento técnico e proposta.",
      marginPercent: 22,
    },
  });
  expect(envio.ok(), await envio.text()).toBeTruthy();
  const demandRef = (await envio.json()).demandRef as string;

  // A entrega roda em segundo plano (D10). O primeiro marco só faz sentido depois dela, e o CRM
  // trata como retroativo o que vier antes — esperar aqui é o que torna o cenário verdadeiro.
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

  // ---- 2. Os eventos entram pela porta de máquina, com a chave real do par --------------------
  // Os instantes são os de AGORA, e crescentes — não retroativos.
  //
  // Vale a explicação, porque a primeira versão deste spec errou aqui e a tela contou a verdade:
  // com `occurred_at` duas horas no passado, os eventos entraram na timeline e NÃO moveram o
  // ciclo da demanda, porque o CRM recusa retroceder o estado com um fato anterior ao que já
  // conhece. O badge continuou em "Na fila, sem dono" enquanto o painel dizia "Aguardando o
  // cliente" — comportamento correto, cenário errado. Um marco acontece DEPOIS da entrega.
  let relogio = Date.now();
  async function empurrar(corpo: Record<string, unknown>) {
    relogio += 1000;
    const r = await request.post(`${portaBase}/demands/${demandRef}/events`, {
      headers: { "X-Pair-Key": chave, "Idempotency-Key": `e2e-${stamp}-${relogio}` },
      data: { ...corpo, occurred_at: new Date(relogio).toISOString() },
    });
    expect(r.status(), await r.text()).toBe(202);
  }

  await empurrar(
    {
      event: "assigned",
      actor: { name: "Marina Alves", presales_user_id: "u_marina" },
      elapsed: { since_sent_seconds: 420 },
    },
  );
  await empurrar(
    {
      event: "in_analysis",
      actor: { name: "Marina Alves", presales_user_id: "u_marina" },
      elapsed: { since_sent_seconds: 5400, since_assigned_seconds: 4980 },
    },
  );
  await empurrar(
    {
      event: "pricing_ready",
      actor: { name: "Marina Alves" },
      note: "Precificação v1, com desconto de linha aprovado.",
    },
  );

  const retrato = await request.put(`${portaBase}/demands/${demandRef}/project`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `e2e-projeto-${stamp}` },
    data: {
      presales_project_id: `p_e2e_${stamp}`,
      status: "waiting_customer",
      owner: { name: "Marina Alves", presales_user_id: "u_marina" },
      scope_summary:
        "SD-WAN em 12 unidades e 2 datacenters, com gestão centralizada e failover por LTE nas filiais sem link secundário.",
      technical_risks: [
        { description: "Janela de migração de 4 horas por unidade", severity: "alta" },
        { description: "Link secundário ausente em 3 sites", severity: "media" },
        { description: "Inventário de CPEs desatualizado", severity: "baixa" },
      ],
      poc: { exists: true, status: "in_progress", acceptance_decision: "pendente" },
      working_value: { amount: 1_050_000, currency: "BRL", computed_at: new Date().toISOString() },
      link: "https://192.168.3.166/projects/p_e2e",
    },
  });
  expect(retrato.status(), await retrato.text()).toBe(200);

  // ---- 3. A tela ------------------------------------------------------------------------------
  await page.goto(`/app/opportunities/${opportunityId}`);
  await page.getByRole("tab", { name: "CMPCP" }).click();

  // O painel do projeto: status, dono, escopo e riscos, com a severidade visível.
  await expect(page.getByText("Projeto no pré-vendas")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Aguardando o cliente")).toBeVisible();
  await expect(page.getByText("com Marina Alves")).toBeVisible();
  await expect(page.getByText(/SD-WAN em 12 unidades/)).toBeVisible();
  await expect(page.getByText("Janela de migração de 4 horas por unidade")).toBeVisible();
  // O valor em trabalho aparece dizendo que JÁ substitui o da oportunidade.
  //
  // Na F3 esta linha afirmava o contrário, e estava certa: a trilha de valor não existia e
  // sobrescrever sem rastro era exatamente o que a D21 proibia. A F4 construiu a trilha, e a
  // frase mudou junto — deixar a antiga aqui faria o teste defender uma tela que passou a mentir.
  await expect(page.getByText(/já aplicado ao valor da oportunidade/)).toBeVisible();
  await expect(page.getByText(/POC: em andamento — aceite: pendente/)).toBeVisible();

  // A timeline: os três eventos, na ordem do fato, com o marco marcado.
  // O badge do cartão acompanha o ciclo: os eventos moveram a demanda de `queued` para
  // `in_analysis`, e a tela mostra o estado REAL do outro lado, não o da entrega.
  //
  // `.first()` nas duas linhas abaixo desde a F12: a FaseBar repete o rótulo do marco de
  // relance, então o mesmo texto aparece duas vezes na tela de propósito — a asserção real é
  // a mesma, só deixa de presumir unicidade que o F12 encerrou.
  await expect(page.getByText("Em análise", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Assumida", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Análise técnica iniciada").first()).toBeVisible();
  await expect(page.getByText("Precificação pronta").first()).toBeVisible();
  await expect(page.getByText("Precificação v1, com desconto de linha aprovado.")).toBeVisible();
  // A atividade NÃO é marco, e os dois primeiros são: o emblema separa o que avisa do que só conta.
  await expect(page.getByText("marco").first()).toBeVisible();

  // Viewport ALTA, e não só `fullPage: true`.
  //
  // Neste shell o body não rola — quem rola é um container interno —, então `fullPage` captura a
  // viewport e nada mais: a primeira captura desta fase saiu com 720px de altura e cortou a
  // timeline inteira, que é justamente o que a fase entrega. É a mesma armadilha que já custou
  // uma leitura errada em fases anteriores: a captura mente por omissão, e o texto do teste
  // continuava passando.
  await page.setViewportSize({ width: 1440, height: 2200 });
  await expect(page.getByText("Precificação pronta")).toBeVisible();
  await page.screenshot({ path: "capturas-cdc16-f3/painel-e-timeline-1440.png", fullPage: true });

  // 390 com RELOAD: o shell decide o layout na montagem, e trocar o viewport sem recarregar
  // captura a página larga espremida — foi assim que a F1 quase deu por boa uma tabela cortada.
  await page.setViewportSize({ width: 390, height: 1800 });
  await page.reload();
  await page.getByRole("tab", { name: "CMPCP" }).click();
  await expect(page.getByText("Projeto no pré-vendas")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Janela de migração de 4 horas por unidade")).toBeVisible();
  await page.screenshot({ path: "capturas-cdc16-f3/painel-e-timeline-390.png", fullPage: true });
});
