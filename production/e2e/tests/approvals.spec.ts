import "dotenv/config";
import { test, expect } from "@playwright/test";

/**
 * Fase 9 (doc 10 §3), critério de validação central: "uma aprovação real muda o estado real
 * da oportunidade/proposta associada". Cobre os 3 caminhos reais do módulo `approvals`:
 * (1) aprovação automática abaixo do limite de desconto da organização (envio direto, sem
 * fila); (2) escalonamento acima do limite + decisão "aprovado" (mantém o desconto
 * solicitado, finaliza o envio); (3) aprovação parcial real com 2 itens — um aprovado (mantém
 * o desconto pedido), outro rejeitado (capado de volta ao limite real) — prova que a decisão
 * muda o valor real da proposta (`total_value` recalculado pelo backend), não só um rótulo.
 */
const stamp = Date.now();
const adminEmail = `admin@fase9-aprovacoes-e2e-${stamp}.test`;
const adminPassword = "SenhaForte123!";
const orgDisplayName = `Fase9 Aprovacoes E2E ${stamp}`;
const companyName = `Empresa Aprovacoes E2E ${stamp}`;
const opportunityName = `Oportunidade Aprovacoes E2E ${stamp}`;
const productCode = `PRD-F9-E2E-${stamp}`;
const productName = `Produto Aprovações E2E ${stamp}`;

test("aprovação automática abaixo do limite, escalonamento acima com decisão real e aprovação parcial real com efeito real no dado", async ({ page, request }) => {
  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase9 Aprovações E2E", email: adminEmail, senha: adminPassword },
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

  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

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

  /**
   * **Pré-requisito novo da Fase 3 do doc 14 (escopo 4, decisão D21):** Produtos e Propostas ficam
   * atrás do gate da integração Pre-Sales — o catálogo de produtos e a geração de proposta vêm
   * dela. Numa organização nova o item de menu não aparece e `/app/products` é barrada pelo
   * `IntegrationGate`, então este teste faz o que um administrador faria: habilita a integração em
   * Administração > Integrações antes de cadastrar produto.
   *
   * ⚠ Consequência real, registrada no §4.3: como a sincronização com o Pre-Sales é pendência
   * declarada, esse switch hoje **só destrava as telas** — e sem ele uma organização nova não
   * consegue criar produto nem proposta. A própria tela diz isso, em vez de sugerir que habilitar
   * importa catálogo.
   */
  await page.goto("/app/admin/integrations");
  await page.getByRole("tab", { name: "Outras integrações" }).click();
  const presalesCard = page.getByTestId("integration-catalog-presales");
  await presalesCard.locator("#integration-presales-enabled").check();
  await Promise.all([
    page.waitForLoadState("load"),
    presalesCard.getByRole("button", { name: "Salvar" }).click(),
  ]);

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

  const proposalV1Card = page.locator("div.rounded-ds.border").filter({ hasText: "Proposta v1" });
  await proposalV1Card.getByRole("button", { name: "Marcar como enviada" }).click();
  // Nenhuma fila real criada — direto para "Enviada", nunca "Aguardando aprovação".
  await expect(page.getByText(/Proposta v1.*Enviada/)).toBeVisible();
  await expect(page.getByText("Aguardando aprovação")).not.toBeVisible();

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

  const proposalV2Card = page.locator("div.rounded-ds.border").filter({ hasText: "Proposta v2" });
  await proposalV2Card.getByRole("button", { name: "Marcar como enviada" }).click();
  await expect(page.getByText(/desconto acima do limite da organização/)).toBeVisible();
  await expect(page.getByText(/Proposta v2.*Aguardando aprovação/)).toBeVisible();

  // Critério central da fase (doc 10 §3): decisão real na fila de Aprovações muda o estado
  // real da proposta associada — não um `useState` local como no protótipo.
  await page.getByRole("link", { name: "Aprovações" }).click();
  await page.waitForURL(/\/app\/approvals$/);
  await expect(page.getByText(/Desconto acima do limite — Proposta v2/)).toBeVisible();

  const approvalCard = page.getByText(/Desconto acima do limite — Proposta v2/).locator("../../..");
  const itemRows = approvalCard.locator("div.rounded-ds.border").filter({ hasText: "%" });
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
  await itemRows.filter({ hasText: "30%" }).getByRole("button", { name: "Aprovar" }).click();
  await expect(itemRows.filter({ hasText: "30%" }).getByText("Aprovado")).toBeVisible();

  // Rejeitar capa de volta ao teto de AUTO-APROVAÇÃO (15%, a faixa automática), nunca cancela o
  // item. Capar no teto da faixa em que ele caiu deixaria o desconto ainda pendente de aprovação
  // depois de uma rejeição, o que não é rejeitar.
  await itemRows.filter({ hasText: "40%" }).getByRole("button", { name: "Rejeitar" }).click();
  await expect(itemRows.filter({ hasText: "40%" }).getByText("Rejeitado")).toBeVisible();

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
  await expect(page.getByText(/Proposta v2 • Enviada • BRL 155\.00/)).toBeVisible();
});
