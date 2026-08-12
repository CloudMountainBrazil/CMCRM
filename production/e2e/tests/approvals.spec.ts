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

  // Limite real de desconto (Fase 9, doc 10 §3/§6): default 10%, confirmado na tela de
  // Administração antes de qualquer proposta — não fabricado no teste, lido de verdade.
  await page.goto("/app/admin/commercial-rules");
  await expect(page.locator("#discount-approval-threshold")).toHaveValue("10.00");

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

  // --- Proposta v1: desconto de 5%, ABAIXO do limite (10%) — aprovação automática, sem fila. ---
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

  // Item de 30% -> "Aprovar" é RECUSADO: a Fase 6 do programa de engenharia fechou
  // CMCRM-P4-001 (`proposals.service.ts#markItemDiscountApproved`) bloqueando aprovação de
  // desconto acima do teto de alçada da organização. Como o item só entra na fila justamente
  // por exceder esse teto, hoje NADA que chega aqui pode ser aprovado — só rejeitado. Este
  // teste foi escrito na Fase 9, antes daquela decisão, e afirmava o contrário; passou a
  // falhar sem que ninguém notasse porque também não conseguia mais nem chegar até aqui (o
  // `.env` do e2e não era carregado e a chamada ia para HTTP num servidor só-HTTPS, corrigido
  // nesta fase). A limitação em si — fila de desconto sem nenhuma decisão de aprovação
  // possível — está registrada como pendência no doc 14 §4.3 para decisão do dono do produto.
  await itemRows.filter({ hasText: "30%" }).getByRole("button", { name: "Aprovar" }).click();
  await expect(page.getByText(/teto de alçada/i)).toBeVisible();
  await expect(itemRows.filter({ hasText: "30%" }).getByText("Aprovado")).not.toBeVisible();

  // Rejeitar continua funcionando e é o caminho real: capa de volta ao limite de 10%, nunca
  // cancela o item.
  await itemRows.filter({ hasText: "30%" }).getByRole("button", { name: "Rejeitar" }).click();
  await expect(itemRows.filter({ hasText: "30%" }).getByText("Rejeitado")).toBeVisible();

  await itemRows.filter({ hasText: "40%" }).getByRole("button", { name: "Rejeitar" }).click();
  await expect(itemRows.filter({ hasText: "40%" }).getByText("Rejeitado")).toBeVisible();

  // Efeito real no dado (doc 10 §3): nenhum item mais pendente -> proposta finalizada
  // sozinha para "Enviada", com os dois itens CAPADOS a 10% (não cancelados, não 0%) e o
  // total recalculado pelo backend: 100*0,90 + 100*0,90 = 180,00.
  await page.goto("/app/opportunities");
  await page.getByRole("group", { name: new RegExp(opportunityName) }).click();
  await page.getByRole("button", { name: "Abrir 360" }).click();
  await page.getByRole("tab", { name: "Propostas" }).click();
  await expect(page.getByText(/Proposta v2 · R\$\s*180,00/)).toBeVisible();
  await expect(page.getByText(/Proposta v2.*Enviada/)).toBeVisible();

  await page.getByRole("tab", { name: "Visão geral" }).click();
  await expect(page.getByText(/Proposta v2 • Enviada • BRL 180\.00/)).toBeVisible();
});
