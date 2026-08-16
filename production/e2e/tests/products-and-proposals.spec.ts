import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 8 (doc 10 §3), critério de validação central: "criar uma proposta real, anexá-la a
 * uma oportunidade, ver o resumo real na 360 (não mais o diálogo fixo do protótipo)".
 * Também cobre "catálogo de produtos real" (CRUD: cria produto real pela UI de `/app/
 * products`) e o cálculo real do valor total (backend, não estimativa de frontend).
 */
const stamp = Date.now();
const adminEmail = `admin@fase8-produtos-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase8 Produtos E2E ${stamp}`;
const companyName = `Empresa Propostas E2E ${stamp}`;
const opportunityName = `Oportunidade Propostas E2E ${stamp}`;
const productCode = `PRD-E2E-${stamp}`;
const productName = `Produto E2E ${stamp}`;

test("produto real no catálogo + proposta real anexada a uma oportunidade, com valor total calculado pelo backend e persistido", async ({ page, request }) => {
  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase8 Produtos E2E", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "66.777.888/0001-99",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Propostas E2E" }],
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

  // Produto real no catálogo (Fase 8, doc 10 §3, "catálogo de produtos real") — preço
  // redondo (R$ 100,00) para a asserção do valor total da proposta ser exata e legível.
  /**
   * Pré-requisito novo da Fase 3 do doc 14 (escopo 4, decisão D21): Produtos e Propostas ficam atrás
   * do gate da integração Pre-Sales — numa organização nova o item de menu não aparece e
   * `/app/products` é barrada pelo `IntegrationGate`. Este teste faz o que um administrador faria.
   */
  await page.goto("/app/admin/integrations");
  await page.getByRole("tab", { name: "Outras integrações" }).click();
  const presalesGate = page.getByTestId("integration-catalog-presales");
  await presalesGate.locator("#integration-presales-enabled").check();
  await Promise.all([
    page.waitForLoadState("load"),
    presalesGate.getByRole("button", { name: "Salvar" }).click(),
  ]);

  await page.goto("/app/products");
  await expect(page.getByText("Nenhum produto cadastrado ainda")).toBeVisible();
  await page.getByRole("button", { name: "+ Produto" }).click();
  await page.locator("#product-code").fill(productCode);
  await page.locator("#product-name").fill(productName);
  await page.locator("#product-price").fill("100,00");
  await page.getByRole("button", { name: "Criar produto" }).click();
  await expect(page.getByText(productName)).toBeVisible();
  await expect(page.getByText(/R\$\s*100,00/)).toBeVisible();

  // Empresa + oportunidade reais (pré-requisito de negócio para a proposta).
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

  // Aba "Propostas" — antes do religamento desta fase era `ModuleNotBuiltYet` (placeholder
  // honesto), aqui é dado real: começa vazia de verdade, sem fixture nenhuma.
  await page.getByRole("tab", { name: "Propostas" }).click();
  await expect(page.getByText("Nenhuma proposta criada ainda para esta oportunidade.")).toBeVisible();

  // Proposta real: 2 unidades do produto (R$ 100,00) com 10% de desconto —
  // 2 * 100,00 * 0,90 = R$ 180,00, CALCULADO PELO BACKEND (snapshot do preço do produto no
  // momento da criação), não uma estimativa fabricada no frontend.
  await page.getByRole("button", { name: "+ Proposta" }).click();
  await page.locator("#proposal-item-0-product").click();
  await page.getByRole("option", { name: `${productCode} — ${productName}` }).click();
  await page.locator("#proposal-item-0-qty").fill("2");
  await page.locator("#proposal-item-0-discount").fill("10");
  await page.getByLabel("Condições (opcional)").fill("Pagamento à vista com 10% de desconto.");
  await page.getByRole("button", { name: "Criar proposta" }).click();

  await expect(page.getByText(/Proposta v1 · R\$\s*180,00/)).toBeVisible();
  await expect(page.getByText("Rascunho")).toBeVisible();

  // Critério "tudo persistido": recarrega a página (estado local do React é descartado) e
  // confirma que a proposta real sobreviveu, lida de volta via GET /proposals real.
  await page.reload();
  await page.getByRole("tab", { name: "Propostas" }).click();
  await expect(page.getByText(/Proposta v1 · R\$\s*180,00/)).toBeVisible();

  // Avança o status real (PATCH /proposals/:id) — reflete tanto na própria aba quanto no
  // resumo real da aba "Visão geral" (`opportunities.latestProposalSummary`, cross-módulo
  // via `OpportunitiesService.update`, nunca escrita direta na tabela de outro módulo).
  await page.getByRole("button", { name: "Marcar como enviada" }).click();
  await expect(page.getByText("Enviada")).toBeVisible();

  await page.getByRole("tab", { name: "Visão geral" }).click();
  await expect(page.getByText(/Proposta v1 • Enviada • BRL 180\.00/)).toBeVisible();
});
