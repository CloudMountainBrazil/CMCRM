import "dotenv/config";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * F13 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — não entrega código de
 * produto, entrega o MANUAL DO USUÁRIO (`docs/manual/MANUAL_DO_USUARIO.md`). Este spec só existe
 * para gerar as capturas de tela que o manual referencia, na mesma prática das fases anteriores
 * (login real no Keycloak, cenário montado pela PORTA DE MÁQUINA e pela rota autenticada, nunca
 * por insert no banco).
 *
 * ## O estado "não pareado" é MOCADO, de propósito, e só ele
 *
 * Esta instalação (cmcrm-dev-01) já está pareada de verdade com o PreSales dev
 * (home-comercial-01) — o par é um SINGLETON por INSTALAÇÃO (`platform_presales_pair`,
 * `packages/db/src/presales-pair.ts`), não por organização dentro dela. Qualquer organização
 * nova criada aqui nasce "integrada", porque quem decide isso é a instalação inteira, não o
 * tenant. Não existe hoje uma instalação de desenvolvimento sem par para capturar o estado
 * "Não integrado" de verdade, e desfazer o par real só para esta captura quebraria a integração
 * para todo mundo que depende dela (todos os outros specs desta suíte incluídos) — o tipo de
 * alteração destrutiva em ambiente compartilhado que esta fase não está autorizada a fazer.
 *
 * A saída: interceptar SÓ a resposta de `GET /presales/status` com `page.route` — nenhum dado
 * real muda, nenhum outro endpoint é tocado, e o componente que renderiza é o componente de
 * verdade (`IntegracaoComPreSales` em `PresalesPanel.tsx`) recebendo o payload que ele receberia
 * de uma instalação sem par. É a mesma técnica que qualquer suíte Playwright usa para simular um
 * estado de borda sem construir infraestrutura nova — não é um mock de produto, é um mock de UMA
 * chamada de rede, dentro de um teste.
 *
 * ## Por que não há organização "já pareada" reaproveitada
 *
 * O pareamento é por INSTALAÇÃO, não por tenant (mesmo motivo acima) — então uma organização nova
 * criada por este spec já nasce integrada, e não há vantagem em reusar uma organização antiga só
 * por ela already existir.
 *
 * ## Limpeza
 *
 * `POST /organizations/bootstrap` não tem rota de exclusão por decisão de arquitetura
 * (`apps/api/scripts/purge-test-tenants.ts`, doc 21 Fase 4): a suíte inteira cria organizações de
 * teste e nenhum spec as apaga sozinho — a limpeza é o job periódico `cmcrm-purge-e2e.timer`, que
 * preserva por lista explícita. Este spec segue a mesma prática de todos os outros (F3/F6/F7/F12):
 * nome com timestamp, e-mail em `.test`, nenhuma tentativa de teardown ad-hoc.
 *
 * ⚠ O CI do CMCRM não roda Playwright. Este spec é prova de fase, executada à mão com a stack de
 * pé.
 */

const stamp = Date.now();
const adminEmail = `admin@cdc16-f13-e2e-${stamp}.test`;
const gerenteEmail = `gerente@cdc16-f13-e2e-${stamp}.test`;
const orgDisplayName = `CDC16 F13 E2E ${stamp}`;
const PASTA_DE_CAPTURAS = "capturas-cdc16-f13-manual";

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

test.setTimeout(300_000);

test("capturas do manual do usuário: aba PreSales (pareado e não pareado), fila sem dono e cancelamento", async ({
  page,
  request,
}) => {
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const portaBase = `${apiBase}/external/presales/v1`;
  const chave = chaveDoPar();

  // ---- Organização de teste, com uma equipe (para a alçada do cancelamento) --------------------
  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC16 F13", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-66",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC16 F13" }],
    },
  });
  expect(bootstrap.ok(), await bootstrap.text()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  const token = await tokenDeAcesso(page);
  const auth = { Authorization: `Bearer ${token}` };

  const orgResposta = await request.get(`${apiBase}/organizations/me`, { headers: auth });
  expect(orgResposta.ok(), await orgResposta.text()).toBeTruthy();
  const orgId = (await orgResposta.json()).id as string;

  // Equipe + gerente, para a captura do cancelamento (D18: aprovação do líder direto).
  const equipes = await request.get(`${apiBase}/teams`, { headers: auth });
  expect(equipes.ok(), await equipes.text()).toBeTruthy();
  const teamId = (await equipes.json())[0].id as string;

  const convite = await request.post(`${apiBase}/users/invite`, {
    headers: auth,
    data: {
      name: "Gerente CDC16 F13",
      email: gerenteEmail,
      permissionProfileSlug: "gestor-comercial",
      teamId,
    },
  });
  expect(convite.ok(), await convite.text()).toBeTruthy();
  const gerenteId = (await convite.json()).id as string;

  await request.patch(`${apiBase}/teams/${teamId}`, {
    headers: auth,
    data: { managerUserId: gerenteId },
  });

  const usuarios = await request.get(`${apiBase}/users`, { headers: auth });
  const lista = (await usuarios.json()) as { items?: Array<{ id: string; email: string }> } | Array<{ id: string; email: string }>;
  const todos = Array.isArray(lista) ? lista : (lista.items ?? []);
  const meuId = todos.find((u) => u.email === adminEmail)?.id as string;
  await request.patch(`${apiBase}/users/${meuId}/assignment`, {
    headers: auth,
    data: { teamId },
  });

  // ---- Empresa e oportunidade principal, pelo caminho real do vendedor -------------------------
  const empresa = await request.post(`${apiBase}/companies`, {
    headers: auth,
    data: {
      name: `Indústria F13 ${stamp}`,
      legalName: `Indústria F13 ${stamp} S.A.`,
      taxId: "98.765.432/0001-11",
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
  // CAPTURA 01 — a aba PreSales quando a instalação NÃO está pareada (mock só do /presales/status)
  // =================================================================================================
  await page.route("**/api/presales/status", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hasKey: false,
        keyHint: null,
        keyReceivedAt: null,
        keyRemovedAt: null,
        environment: "dev",
        presalesInstallationId: null,
        presalesCustomerId: null,
        presalesEnvironment: null,
        queueEnabled: null,
        verifiedAt: null,
        verifyError: null,
        crossEnvironment: false,
        baseUrlConfigured: false,
        integrado: false,
        motivo: "Nenhum par com o PreSales está declarado no CMSaaS para esta instalação.",
      }),
    });
  });

  await page.goto(`/app/opportunities/${opportunityId}`);
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByText("Não integrado")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Nenhum par com o PreSales está declarado")).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar para pré-vendas" })).toHaveCount(0);
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/01-oportunidade-aba-presales-nao-pareado.png`,
    fullPage: true,
  });

  await page.unroute("**/api/presales/status");
  await page.reload();
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByText("Integrado", { exact: true })).toBeVisible({ timeout: 20_000 });

  // =================================================================================================
  // CAPTURA 02 — o formulário "Enviar para pré-vendas" aberto (a ficha e o que viaja / não viaja)
  // =================================================================================================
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
  await dialogo.getByLabel("O que você precisa da pré-venda").fill("Dimensionamento técnico e proposta comercial.");
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/02-formulario-envio-presales.png`,
    fullPage: false,
  });
  // Não confirma o envio por este caminho — o envio real, abaixo, entra pela mesma rota que o
  // botão chama, e assim a captura 03 em diante já nasce com o cenário completo (fase, projeto,
  // proposta) sem depender da IA da ficha, que fica fora do escopo desta fase.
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

  // ---- Eventos, projeto e proposta, pela porta de máquina — enriquecem a aba para a captura 03 --
  let relogio = Date.now();
  async function empurrar(corpo: Record<string, unknown>) {
    relogio += 1000;
    const r = await request.post(`${portaBase}/demands/${demandRef}/events`, {
      headers: { "X-Pair-Key": chave, "Idempotency-Key": `f13-e2e-${stamp}-${relogio}` },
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

  const retrato = await request.put(`${portaBase}/demands/${demandRef}/project`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `f13-e2e-projeto-${stamp}` },
    data: {
      presales_project_id: `p_f13_e2e_${stamp}`,
      status: "waiting_customer",
      owner: { name: "Marina Alves", presales_user_id: "u_marina" },
      scope_summary:
        "Troca de CLPs e supervisório em 2 linhas de produção, com integração ao MES e treinamento da equipe de manutenção.",
      technical_risks: [
        { description: "Janela de parada de linha limitada a 6 horas por turno", severity: "alta" },
        { description: "Protocolo do MES atual não documentado", severity: "media" },
      ],
      poc: { exists: true, status: "in_progress", acceptance_decision: "pendente" },
      working_value: { amount: 1_090_000, currency: "BRL", computed_at: new Date().toISOString() },
      link: "https://192.168.3.166/projects/p_f13_e2e",
    },
  });
  expect(retrato.status(), await retrato.text()).toBe(200);

  const documentoProposta = Buffer.from(`PROPOSTA COMERCIAL F13 E2E ${stamp}\n`, "utf-8");
  const proposta = await request.post(`${portaBase}/demands/${demandRef}/proposals`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `f13-e2e-proposta-${stamp}` },
    data: {
      presales_proposal_id: `prop_f13_e2e_${stamp}`,
      version: 1,
      status: "sent",
      proposal_type: "commercial",
      total_value: 1_090_000,
      currency: "BRL",
      valid_until: "2026-12-31",
      payment_terms: "30/60 dias",
      delivery_terms: "60 dias após o pedido",
      items: [
        {
          code: "CLP-INDUSTRIAL",
          description: "CLP industrial com módulos de expansão",
          quantity: 8,
          unit_price: 90000,
          discount_percent: 0,
          line_total: 720000,
        },
        {
          code: "SERV-INTEGRACAO-MES",
          description: "Integração ao MES e treinamento",
          quantity: 1,
          unit_price: 370000,
          discount_percent: 0,
          line_total: 370000,
        },
      ],
      approval: {
        approved_by: { name: "Marina Alves", presales_user_id: "u_marina" },
        approved_at: new Date().toISOString(),
        max_discount_percent: 30,
      },
      document: {
        filename: "proposta-v1.pdf",
        mime_type: "application/pdf",
        size_bytes: documentoProposta.length,
        sha256: createHash("sha256").update(documentoProposta).digest("hex"),
      },
      link: "https://192.168.3.166/projects/p_f13_e2e",
    },
  });
  expect(proposta.status(), await proposta.text()).toBe(201);

  // =================================================================================================
  // CAPTURA 03 — a aba PreSales pareada: barra de fase, cartão da demanda, painel do projeto e a
  // proposta resumida. É o estado de repouso da aba que atualiza sozinha (SSE, provado na F12) —
  // esta captura não precisa reproduzir o evento chegando ao vivo, só mostrar a tela como ela fica.
  // =================================================================================================
  await page.setViewportSize({ width: 1440, height: 2400 });
  await page.reload();
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByText("Projeto no pré-vendas")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("presales-resumo-da-proposta")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Em análise", { exact: true }).first()).toBeVisible();
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/03-oportunidade-aba-presales-pareado.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1400 });

  // =================================================================================================
  // CAPTURA 04 — a fila de oportunidades sem dono (F6), com uma empresa/oportunidade que o
  // pré-vendas subiu pelo caminho secundário, na MESMA organização (o pareamento já foi exercido
  // pelo envio acima, então não é preciso montar uma segunda organização só para isto).
  // =================================================================================================
  const empresaSemDono = await request.post(`${portaBase}/companies`, {
    headers: {
      "X-Pair-Key": chave,
      "Idempotency-Key": `f13-e2e-emp-${stamp}`,
      "X-Crm-Organization-Id": orgId,
    },
    data: {
      name: `Prefeitura do edital F13 ${stamp}`,
      tax_id: "05570714000159",
      sector: "Administração Pública",
    },
  });
  expect(empresaSemDono.status(), await empresaSemDono.text()).toBe(201);
  const idEmpresaSemDono = (await empresaSemDono.json()).crm_company_id as string;

  const oportunidadeSemDono = await request.post(`${portaBase}/opportunities`, {
    headers: {
      "X-Pair-Key": chave,
      "Idempotency-Key": `f13-e2e-opp-${stamp}`,
      "X-Crm-Organization-Id": orgId,
    },
    data: {
      crm_company_id: idEmpresaSemDono,
      name: `Edital que o pré-vendas subiu F13 ${stamp}`,
      presales_project_id: `p-f13-sem-dono-${stamp}`,
      value: 620000,
      expected_close_date: "2026-12-15",
      created_by: { name: "Marina do Pré-vendas" },
    },
  });
  expect(oportunidadeSemDono.status(), await oportunidadeSemDono.text()).toBe(201);

  await page.goto("/app/opportunities/sem-dono");
  await expect(page.getByRole("heading", { name: "Oportunidades sem dono" })).toBeVisible();
  const linhaSemDono = page.getByRole("row", {
    name: new RegExp(`Edital que o pré-vendas subiu F13 ${stamp}`),
  });
  await expect(linhaSemDono).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/04-fila-oportunidades-sem-dono.png`,
    fullPage: true,
  });

  // =================================================================================================
  // CAPTURA 05/06 — o pedido de cancelamento (D18): o formulário na hora de pedir, e a pendência
  // aguardando o líder direto. Não é preciso completar a aprovação para o manual.
  // =================================================================================================
  await page.goto(`/app/opportunities/${opportunityId}`);
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByRole("button", { name: "Cancelar demanda" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Cancelar demanda" }).click();
  const formularioCancelamento = page.getByTestId("presales-form-cancelamento");
  await expect(formularioCancelamento).toBeVisible();
  await page
    .getByTestId("presales-cancelamento-justificativa")
    .fill("O cliente suspendeu o investimento neste trimestre.");
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/05-cancelamento-formulario.png`,
    fullPage: false,
  });

  await page.getByTestId("presales-cancelamento-enviar").click();
  const pendenciaCancelamento = page.getByTestId("presales-cancelamento-pendente");
  await expect(pendenciaCancelamento).toBeVisible({ timeout: 20_000 });
  await expect(pendenciaCancelamento).toContainText("Gerente CDC16 F13");
  await page.screenshot({
    path: `${PASTA_DE_CAPTURAS}/06-cancelamento-pendente-aprovacao.png`,
    fullPage: false,
  });
});
