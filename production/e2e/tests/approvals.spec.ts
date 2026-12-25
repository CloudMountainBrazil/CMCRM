import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin, trocarSenhaObrigatoria, primeiroAcesso } from "./helpers/login.js";
import { obterAccessToken } from "./helpers/sessao.js";
import { resumoDePropostaEsperado } from "./helpers/resumo-proposta.js";

/**
 * Fase 9 (doc 10 §3), critério de validação central: "uma aprovação real muda o estado real
 * da oportunidade/proposta associada". Cobre os 3 caminhos reais do módulo `approvals`:
 * (1) aprovação automática abaixo do limite de desconto da organização (envio direto, sem
 * fila); (2) escalonamento acima do limite + decisão "aprovado" (mantém o desconto
 * solicitado, finaliza o envio); (3) aprovação parcial real com 2 itens — um aprovado (mantém
 * o desconto pedido), outro rejeitado (capado de volta ao limite real) — prova que a decisão
 * muda o valor real da proposta (`total_value` recalculado pelo backend), não só um rótulo.
 */
const apiBaseFase9 = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

/** Organização própria de cada caso, com o Administrador já na tela. */
async function abrirOrganizacao(page: import("@playwright/test").Page, request: import("@playwright/test").APIRequestContext, caso: string) {
  const stamp = Date.now();
  const adminEmail = `admin@fase9-${caso}-e2e-${stamp}.test`;
  const orgDisplayName = `Fase9 Aprovacoes ${caso} E2E ${stamp}`;
  const bootstrapResponse = await request.post(`${apiBaseFase9}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase9 Aprovações E2E", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "77.888.999/0001-00",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Aprovações E2E" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();
  await primeiroAcesso(page, adminEmail, E2E_TEST_PASSWORD);
  return {
    companyName: `Empresa Aprovacoes E2E ${stamp}`,
    opportunityName: `Oportunidade Aprovacoes E2E ${stamp}`,
    productCode: `PRD-F9-E2E-${stamp}`,
    productName: `Produto Aprovações E2E ${stamp}`,
  };
}

test("aprovação automática abaixo do limite envia direto, sem fila", async ({ page, request }) => {
  const { companyName, opportunityName, productCode, productName } = await abrirOrganizacao(page, request, "auto");

  // Limite real de desconto: **15%** numa organização nova. Fase 3 do doc 14 substituiu o
  // percentual único (`organizations.discount_approval_threshold_percent`, default 10%) pela escada
  // de faixas de `approval_tiers`, e o bootstrap semeia a escada aprovada pelo dono do produto
  // (0-15 automático / 15-30 Gestor / 30-50 Diretor) — uma organização nova não tem histórico de
  // teto a preservar. Organizações que JÁ existiam mantiveram o teto que praticavam (migration
  // 0042 ancora a faixa 1 no valor real de cada uma), de propósito: semear 15 nelas faria passarem
  // a auto-aprovar descontos que exigiam aprovação. Confirmado na tela de
  // Administração antes de qualquer proposta — não fabricado no teste, lido de verdade.
  await page.goto("/app/admin/commercial-rules");
  await expect(page.locator("#discount-approval-threshold")).toHaveValue("15");
  /*
   * O passo que HAVIA aqui — habilitar a integração Pre-Sales para poder abrir `/app/products` —
   * saiu na F4 do doc 16 (D37). O catálogo de produtos é do CRM e não é sincronizado com o
   * Pre-Sales (D23), então a tela não depende mais de integração nenhuma. Que este teste chegue ao
   * catálogo numa organização recém-criada, sem ligar coisa alguma, é a segunda prova disso.
   */

  // Produto real (preço redondo, R$ 100,00) e empresa/oportunidade reais.
  await page.goto("/app/products");
  await page.getByRole("button", { name: "+ Produto" }).click();
  await page.locator("#product-code").fill(productCode);
  await page.locator("#product-name").fill(productName);
  await page.locator("#product-price").fill("100,00");
  await page.getByRole("button", { name: "Criar produto" }).click();
  await expect(page.getByText(productName)).toBeVisible();

  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  await page.goto("/app/opportunities");
  await page.getByRole("button", { name: "+ Oportunidade" }).click();
  await page.locator("#opportunity-name").fill(opportunityName);
  await page.locator("#opportunity-company").fill(companyName);
  await page.getByRole("button", { name: new RegExp(companyName) }).click();
  await page.getByRole("button", { name: "Criar oportunidade" }).click();

  const card = page.getByRole("group", { name: new RegExp(opportunityName) });
  await expect(card).toBeVisible();
  await card.click();
  await page.getByRole("button", { name: "Abrir 360" }).click();
  await page.waitForURL(/\/app\/opportunities\/[0-9a-f-]+$/);
  await page.getByRole("tab", { name: "Propostas" }).click();

  // --- Proposta v1: desconto de 5%, ABAIXO do limite (15%) — aprovação automática, sem fila. ---
  await page.getByRole("button", { name: "+ Proposta" }).click();
  await page.locator("#proposal-item-0-product").click();
  await page.getByRole("option", { name: `${productCode} — ${productName}` }).click();
  await page.locator("#proposal-item-0-qty").fill("1");
  await page.locator("#proposal-item-0-discount").fill("5");
  await page.getByRole("button", { name: "Criar proposta" }).click();
  await expect(page.getByText(/Proposta v1 · R\$\s*95,00/)).toBeVisible();

  // O cartão não tem papel nem nome acessível: é o bloco mais interno com o título e a ação dele.
  const proposalV1Card = page
    .locator("div")
    .filter({ hasText: "Proposta v1" })
    .filter({ has: page.getByRole("button", { name: "Marcar como enviada" }) })
    .last();
  await proposalV1Card.getByRole("button", { name: "Marcar como enviada" }).click();
  // Nenhuma fila real criada — direto para "Enviada", nunca "Aguardando aprovação".
  await expect(page.getByText(/Proposta v1.*Enviada/)).toBeVisible();
  await expect(page.getByText("Aguardando aprovação")).not.toBeVisible();
});

test("escalonamento acima do limite com decisão real e aprovação parcial com efeito real no dado", async ({ page, request }) => {
  const { companyName, opportunityName, productCode, productName } = await abrirOrganizacao(page, request, "parcial");

  // Limite real de desconto: **15%** numa organização nova. Fase 3 do doc 14 substituiu o
  // percentual único (`organizations.discount_approval_threshold_percent`, default 10%) pela escada
  // de faixas de `approval_tiers`, e o bootstrap semeia a escada aprovada pelo dono do produto
  // (0-15 automático / 15-30 Gestor / 30-50 Diretor) — uma organização nova não tem histórico de
  // teto a preservar. Organizações que JÁ existiam mantiveram o teto que praticavam (migration
  // 0042 ancora a faixa 1 no valor real de cada uma), de propósito: semear 15 nelas faria passarem
  // a auto-aprovar descontos que exigiam aprovação. Confirmado na tela de
  // Administração antes de qualquer proposta — não fabricado no teste, lido de verdade.
  await page.goto("/app/admin/commercial-rules");
  await expect(page.locator("#discount-approval-threshold")).toHaveValue("15");
  // Aqui o mesmo Administrador pede e decide. Por padrão isso é recusado (D-AUTOAPROVACAO, 08/11);
  // a organização liga a exceção na própria tela. A justificativa continua obrigatória.
  await page.locator("#discount-self-decision-allowed").check();
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(page.getByText("Salvo.")).toBeVisible();

  // Preparo pela API: produto, empresa, oportunidade e a v1 (5%) já enviada. O caminho dela pela
  // tela é o caso acima.
  const token = await obterAccessToken(page);
  expect(token).toBeTruthy();
  const headers = { Authorization: `Bearer ${token}` };
  async function criar(caminho: string, data: Record<string, unknown>) {
    const resposta = await request.post(`${apiBaseFase9}${caminho}`, { headers, data });
    expect(resposta.ok(), await resposta.text()).toBeTruthy();
    return resposta.json();
  }
  const sessao = await request.get(`${apiBaseFase9}/session`, { headers });
  expect(sessao.ok(), await sessao.text()).toBeTruthy();
  const usuarios = await request.get(`${apiBaseFase9}/users?includeInactive=true`, { headers });
  const [admin] = (await usuarios.json()) as Array<{ id: string }>;
  const produto = await criar("/products", { code: productCode, name: productName, referencePrice: 100 });
  const empresa = await criar("/companies", { name: companyName });
  const oportunidade = await criar("/opportunities", { name: opportunityName, companyId: empresa.id, ownerUserId: admin!.id });
  const primeira = await criar("/proposals", {
    opportunityId: oportunidade.id,
    items: [{ productId: produto.id, quantity: 1, discountPercent: 5 }],
  });
  const envio = await criar("/approvals/proposal-submissions", { proposalId: primeira.id });
  expect(envio.requiresApproval).toBe(false);

  await page.goto(`/app/opportunities/${oportunidade.id}`);
  await page.getByRole("tab", { name: "Propostas" }).click();
  await expect(page.getByText(/Proposta v1.*Enviada/)).toBeVisible();

  // --- Proposta v2: 2 itens ACIMA do limite (30% e 40%) — escalonamento real. ---
  await page.getByRole("button", { name: "+ Proposta" }).click();
  await page.locator("#proposal-item-0-product").click();
  await page.getByRole("option", { name: `${productCode} — ${productName}` }).click();
  await page.locator("#proposal-item-0-qty").fill("1");
  await page.locator("#proposal-item-0-discount").fill("30");
  await page.getByRole("button", { name: "+ Item" }).click();
  await page.locator("#proposal-item-1-product").click();
  await page.getByRole("option", { name: `${productCode} — ${productName}` }).click();
  await page.locator("#proposal-item-1-qty").fill("1");
  await page.locator("#proposal-item-1-discount").fill("40");
  await page.getByRole("button", { name: "Criar proposta" }).click();
  // 100*0,70 + 100*0,60 = 130,00 — total calculado pelo backend a partir do desconto solicitado.
  await expect(page.getByText(/Proposta v2 · R\$\s*130,00/)).toBeVisible();

  // O cartão não tem papel nem nome acessível: é o bloco mais interno com o título e a ação dele.
  const proposalV2Card = page
    .locator("div")
    .filter({ hasText: "Proposta v2" })
    .filter({ has: page.getByRole("button", { name: "Marcar como enviada" }) })
    .last();
  await proposalV2Card.getByRole("button", { name: "Marcar como enviada" }).click();
  await expect(page.getByText(/desconto acima do limite da organização/)).toBeVisible();
  await expect(page.getByText(/Proposta v2.*Aguardando aprovação/)).toBeVisible();

  // Critério central da fase (doc 10 §3): decisão real na fila de Aprovações muda o estado
  // real da proposta associada — não um `useState` local como no protótipo.
  // A 1280 px o menu lateral fica na gaveta (abaixo de 1520 px).
  await page.getByRole("button", { name: "Abrir menu" }).click();
  await page.getByRole("link", { name: "Aprovações" }).click();
  await page.waitForURL(/\/app\/approvals$/);
  await expect(page.getByText(/Desconto acima do limite — Proposta v2/)).toBeVisible();

  const approvalCard = page.getByText(/Desconto acima do limite — Proposta v2/).locator("../../..");
  // Linha do item: dois níveis acima do rótulo ("… — desconto de N% solicitado").
  const itemRows = approvalCard.getByText(/desconto de \d+% solicitado/).locator("xpath=../..");
  await expect(itemRows).toHaveCount(2);

  /**
   * **APROVAÇÃO PARCIAL REAL — e é a prova, pela interface, do fix da pendência §4.3 item 5.**
   *
   * Até a Fase 3 do doc 14 este trecho afirmava o contrário: aprovar dava erro de "teto de alçada".
   * O motivo era um beco sem saída — um item só entrava na fila por exceder o teto único, e o fix
   * de CMCRM-P4-001 recusava aprovar acima do MESMO teto, então nada que chegava aqui podia ser
   * aprovado. Aquele fix estava certo; ele só constatou que não existia segunda alçada.
   *
   * Agora quem decide é a FAIXA: 30% cai na faixa 2 (15-30%, exige `approvals.decide`) e o
   * administrador aprova de verdade. O 40% é rejeitado, e a proposta termina com **um item
   * aprovado e um capado** — que é exatamente o que "aprovação parcial" no título deste teste
   * promete e que era impossível antes.
   */
  // Toda decisão exige justificativa (D-AUTOAPROVACAO, 08/11).
  await itemRows.filter({ hasText: "30%" }).getByPlaceholder(/Justificativa da decisão/).fill("Dentro da alçada");
  await itemRows.filter({ hasText: "30%" }).getByRole("button", { name: "Aprovar" }).click();
  await expect(itemRows.filter({ hasText: "30%" }).getByText("Aprovado", { exact: true })).toBeVisible();

  // Rejeitar capa de volta ao teto de AUTO-APROVAÇÃO (15%, a faixa automática), nunca cancela o
  // item. Capar no teto da faixa em que ele caiu deixaria o desconto ainda pendente de aprovação
  // depois de uma rejeição, o que não é rejeitar.
  await itemRows.filter({ hasText: "40%" }).getByPlaceholder(/Justificativa da decisão/).fill("Acima do limite");
  await itemRows.filter({ hasText: "40%" }).getByRole("button", { name: "Rejeitar" }).click();
  await expect(itemRows.filter({ hasText: "40%" }).getByText("Rejeitado", { exact: true })).toBeVisible();

  // Efeito real no dado (doc 10 §3): nenhum item mais pendente -> proposta finalizada sozinha
  // para "Enviada". O item aprovado MANTÉM os 30% pedidos; o rejeitado é capado a 15%.
  // 100*0,70 + 100*0,85 = 155,00 — total recalculado pelo backend.
  await page.goto("/app/opportunities");
  await page.getByRole("group", { name: new RegExp(opportunityName) }).click();
  await page.getByRole("button", { name: "Abrir 360" }).click();
  await page.getByRole("tab", { name: "Propostas" }).click();
  await expect(page.getByText(/Proposta v2 · R\$\s*155,00/)).toBeVisible();
  await expect(page.getByText(/Proposta v2.*Enviada/)).toBeVisible();

  await page.getByRole("tab", { name: "Visão geral" }).click();
  await expect(page.getByText(resumoDePropostaEsperado(2, "Enviada", "BRL", 155))).toBeVisible();
});

/**
 * Fase 8 (doc 14 §8.2, D30) — critério de aceite central: "uma proposta com desconto acima do
 * teto é aprovada pelo gestor real do vendedor, provado e2e". Antes desta fase, quem aprovava
 * era qualquer usuário com a capacidade da faixa (`approvals.decide`) — o teste acima usa o
 * `org_admin` do bootstrap, que sempre passa (papel estrutural) e por isso não prova a
 * hierarquia real. Este teste usa um vendedor de verdade, com um gestor de verdade
 * (`teams.manager_user_id`), e prova as duas metades do critério: o gestor real aprova; outro
 * usuário com a MESMA capacidade, mas que não é o gestor daquele vendedor, é recusado.
 */
async function loginWithForcedPasswordChange(
  page: import("@playwright/test").Page,
  email: string,
  temporaryPassword: string,
  newPassword: string,
) {
  await irParaLogin(page);
  await entrarComCredencial(page, email, temporaryPassword);
  /**
   * F6 do doc 17 — a troca obrigatória é do PRODUTO agora, na rota `/senha`, e ela pede a senha
   * ATUAL além da nova: são TRÊS campos de senha, não dois. O `input[type="password"]` por
   * índice servia à tela do Keycloak e aqui preencheria "senha atual" com a senha NOVA. O
   * `if (!page.url().endsWith("/app"))` também saiu: o convidado sempre chega com
   * `must_change_password`, então a tela de troca não é um talvez — é o caminho.
   */
  await trocarSenhaObrigatoria(page, temporaryPassword, newPassword);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
}

test("Fase 8: gestor real do vendedor aprova desconto acima do teto; outro gestor com a mesma capacidade é recusado", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const adminEmail2 = `admin@fase8-hierarquia-${stamp}.test`;
  const adminPassword2 = E2E_TEST_PASSWORD;

  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase8", email: adminEmail2, senha: adminPassword2 },
      organization: {
        nomeExibicao: `Fase8 Hierarquia ${stamp}`,
        razaoSocial: `Fase8 Hierarquia ${stamp} Ltda`,
        cnpj: "12.345.678/0001-90",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: `Equipe Fase 8 ${stamp}` }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await primeiroAcesso(page, adminEmail2, adminPassword2);

  const adminToken = await obterAccessToken(page);
  expect(adminToken).toBeTruthy();
  const adminHeaders = { Authorization: `Bearer ${adminToken}` };

  // Teto 10-30% no bootstrap novo (Fase 3, escada seedada): 25% de desconto cai na faixa
  // manual "comum" (`approvals.decide`), a que este teste exercita.
  const teamsRes = await request.get(`${apiBase}/teams`, { headers: adminHeaders });
  const teams = (await teamsRes.json()) as Array<{ id: string; name: string }>;
  const team = teams.find((t) => t.name === `Equipe Fase 8 ${stamp}`);
  expect(team).toBeTruthy();

  const gestorEmail = `gestor@fase8-hierarquia-${stamp}.test`;
  const outroGestorEmail = `outro-gestor@fase8-hierarquia-${stamp}.test`;
  const vendedorEmail = `vendedor@fase8-hierarquia-${stamp}.test`;

  const inviteGestor = await request.post(`${apiBase}/users/invite`, {
    headers: adminHeaders,
    data: { name: "Gestor Real Fase 8", email: gestorEmail, permissionProfileSlug: "gestor-comercial" },
  });
  expect(inviteGestor.ok(), await inviteGestor.text()).toBeTruthy();
  const { temporaryPassword: gestorTempPassword } = (await inviteGestor.json()) as {
    temporaryPassword: string;
  };

  // Perfil "diretor-comercial" de propósito (não "gestor-comercial"): a visibilidade de
  // oportunidades de um `gestor-comercial` já é escopada às equipes que ELE gerencia
  // (`OpportunitiesService.resolveScopeCondition`), então um segundo gestor sem equipe
  // nenhuma nunca chegaria a ver a oportunidade (404 de escopo, não da alçada — o mesmo
  // raciocínio já registrado no teste de faixa 3 da suíte de integração). "diretor-comercial"
  // não tem regra de escopo própria (visão org-wide, mesmo fallback de "executivo-comercial"),
  // então este teste prova precisamente o que a Fase 8 muda: mesmo enxergando a proposta e
  // tendo a capacidade da faixa (e MAIS: também a de exceção), quem decide continua sendo só o
  // gestor real do vendedor.
  const inviteOutroGestor = await request.post(`${apiBase}/users/invite`, {
    headers: adminHeaders,
    data: {
      name: "Outro Gestor Fase 8",
      email: outroGestorEmail,
      permissionProfileSlug: "diretor-comercial",
    },
  });
  expect(inviteOutroGestor.ok(), await inviteOutroGestor.text()).toBeTruthy();

  const inviteVendedor = await request.post(`${apiBase}/users/invite`, {
    headers: adminHeaders,
    data: {
      name: "Vendedor Fase 8",
      email: vendedorEmail,
      permissionProfileSlug: "executivo-comercial",
      teamId: team!.id,
    },
  });
  expect(inviteVendedor.ok(), await inviteVendedor.text()).toBeTruthy();
  const vendedorUser = (await inviteVendedor.json()) as { id: string; temporaryPassword: string };

  // O gestor real da equipe do vendedor — a peça central da Fase 8 (D30).
  const usersRes = await request.get(`${apiBase}/users?includeInactive=true`, { headers: adminHeaders });
  const users = (await usersRes.json()) as Array<{ id: string; email: string }>;
  const gestorUserId = users.find((u) => u.email === gestorEmail)!.id;

  const setManager = await request.patch(`${apiBase}/teams/${team!.id}`, {
    headers: adminHeaders,
    data: { managerUserId: gestorUserId },
  });
  expect(setManager.ok(), await setManager.text()).toBeTruthy();

  // Vendedor loga de verdade (troca de senha forçada no primeiro login, mesmo padrão real de
  // convite sem SMTP) e cria empresa/oportunidade/proposta com desconto acima do teto.
  const vendedorContext = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true });
  const vendedorPage = await vendedorContext.newPage();
  await loginWithForcedPasswordChange(
    vendedorPage,
    vendedorEmail,
    vendedorUser.temporaryPassword,
    "NovaSenhaVendedor789!",
  );
  const vendedorToken = await obterAccessToken(vendedorPage);
  expect(vendedorToken).toBeTruthy();
  const vendedorHeaders = { Authorization: `Bearer ${vendedorToken}` };
  // O convidado só vira "ativo" no primeiro GET /session, que a tela faz sozinha; sem esperar por
  // ele a chamada direta abaixo corre na frente e a API recusa o responsável (422).
  const sessaoRes = await request.get(`${apiBase}/session`, { headers: vendedorHeaders });
  expect(sessaoRes.ok(), await sessaoRes.text()).toBeTruthy();

  const companyRes = await request.post(`${apiBase}/companies`, {
    headers: vendedorHeaders,
    data: { name: `Empresa Fase 8 ${stamp}` },
  });
  expect(companyRes.ok(), await companyRes.text()).toBeTruthy();
  const company = await companyRes.json();

  // `ownerUserId` explícito: sem ele a oportunidade nasce sem dono (`owner_user_id` é opcional
  // em `CreateOpportunityDto`) e a visibilidade do `gestor-comercial` (escopada às equipes que
  // ele gerencia, `OpportunitiesService.resolveScopeCondition`) nunca a encontraria — nem para
  // o gestor REAL, que também precisa enxergá-la para poder decidir.
  const oppRes = await request.post(`${apiBase}/opportunities`, {
    headers: vendedorHeaders,
    data: {
      name: `Oportunidade Fase 8 ${stamp}`,
      companyId: company.id,
      ownerUserId: vendedorUser.id,
    },
  });
  expect(oppRes.ok(), await oppRes.text()).toBeTruthy();
  const opportunity = await oppRes.json();

  // Produto criado direto pela API — o gate de PreSales é só de tela (registrado no §4.3), o
  // backend de `POST /products` não o verifica.
  const productRes = await request.post(`${apiBase}/products`, {
    headers: vendedorHeaders,
    data: { code: `PRD-F8-${stamp}`, name: `Produto Fase 8 ${stamp}`, referencePrice: 100 },
  });
  expect(productRes.ok(), await productRes.text()).toBeTruthy();
  const product = await productRes.json();

  const proposalRes = await request.post(`${apiBase}/proposals`, {
    headers: vendedorHeaders,
    data: {
      opportunityId: opportunity.id,
      items: [{ productId: product.id, quantity: 1, discountPercent: 25 }],
    },
  });
  expect(proposalRes.ok(), await proposalRes.text()).toBeTruthy();
  const proposal = await proposalRes.json();

  const submitRes = await request.post(`${apiBase}/approvals/proposal-submissions`, {
    headers: vendedorHeaders,
    data: { proposalId: proposal.id },
  });
  expect(submitRes.ok(), await submitRes.text()).toBeTruthy();
  const submitBody = await submitRes.json();
  expect(submitBody.requiresApproval).toBe(true);
  const approvalId = submitBody.approval.id;
  const itemId = submitBody.approval.items[0].id;

  // Metade 1 do critério de aceite: outro gestor com a MESMA capacidade, mas que não é o
  // gestor real do vendedor, é recusado — a mudança central da Fase 8.
  const outroGestorContext = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true });
  const outroGestorPage = await outroGestorContext.newPage();
  const outroGestorInviteJson = await inviteOutroGestor.json();
  await loginWithForcedPasswordChange(
    outroGestorPage,
    outroGestorEmail,
    outroGestorInviteJson.temporaryPassword,
    "NovaSenhaOutroGestor789!",
  );
  const outroGestorToken = await obterAccessToken(outroGestorPage);
  const outroGestorReject = await request.patch(
    `${apiBase}/approvals/${approvalId}/items/${itemId}`,
    {
      headers: { Authorization: `Bearer ${outroGestorToken}` },
      data: { decision: "aprovado", justification: "Decisão do teste" },
    },
  );
  expect(outroGestorReject.status()).toBe(403);
  const outroGestorRejectBody = await outroGestorReject.json();
  expect(outroGestorRejectBody.message).toMatch(/só o gestor direto do vendedor/);
  await outroGestorContext.close();

  // Metade 2 do critério de aceite: o gestor REAL aprova — efeito financeiro real, desconto de
  // 25% sobrevive (não é capado).
  const gestorContext = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true });
  const gestorPage = await gestorContext.newPage();
  await loginWithForcedPasswordChange(
    gestorPage,
    gestorEmail,
    gestorTempPassword,
    "NovaSenhaGestor789!",
  );
  const gestorToken = await obterAccessToken(gestorPage);
  const gestorApprove = await request.patch(`${apiBase}/approvals/${approvalId}/items/${itemId}`, {
    headers: { Authorization: `Bearer ${gestorToken}` },
    data: { decision: "aprovado", justification: "Decisão do teste" },
  });
  expect(gestorApprove.ok(), await gestorApprove.text()).toBeTruthy();
  await gestorContext.close();

  const proposalAfterRes = await request.get(`${apiBase}/proposals/${proposal.id}`, {
    headers: adminHeaders,
  });
  const proposalAfter = await proposalAfterRes.json();
  expect(proposalAfter.status).toBe("enviada");
  expect(Number(proposalAfter.items[0].discountPercent)).toBe(25);
  expect(proposalAfter.items[0].discountApproved).toBe(true);

  await vendedorContext.close();
});
