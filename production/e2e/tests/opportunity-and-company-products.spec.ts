import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * F3 do programa CMCRM — as duas abas "Produtos" (Oportunidade 360 e Empresa 360), rascunho/
 * pré-proposta informal reaproveitando o catálogo real. Critério central: vincular produto↔
 * oportunidade e produto↔empresa como dois vínculos SEPARADOS, e a ponta a ponta de
 * "Promover a Proposta" — item de rascunho vira Proposta real (preço recalculado pelo
 * catálogo ATUAL, não pela estimativa congelada) e o item fica histórico read-only. A aba de
 * Empresa nunca ganha esse botão (proposta sempre nasce de uma oportunidade).
 */
const stamp = Date.now();
const adminEmail = `admin@fase3-produtos-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase3 Produtos E2E ${stamp}`;
const companyName = `Empresa Produtos E2E ${stamp}`;
const opportunityName = `Oportunidade Produtos E2E ${stamp}`;
const productCode = `PRD-F3-E2E-${stamp}`;
const productName = `Produto F3 E2E ${stamp}`;

test("Produtos da Oportunidade 360: vincula rascunho e promove a uma Proposta real; Produtos da Empresa 360: vínculo separado, nunca promove", async ({
  page,
  request,
}) => {
  const bootstrapResponse = await request.post(
    `${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`,
    {
      data: {
        admin: { nomeCompleto: "Admin Fase3 Produtos E2E", email: adminEmail, senha: adminPassword },
        organization: {
          nomeExibicao: orgDisplayName,
          razaoSocial: `${orgDisplayName} Ltda`,
          cnpj: "77.888.999/0001-11",
          pais: "Brasil",
          fusoHorario: "America/Sao_Paulo",
          moeda: "BRL",
        },
        teams: [{ nome: "Equipe Produtos E2E" }],
      },
    },
  );
  expect(bootstrapResponse.ok()).toBeTruthy();

  await irParaLoginDoKeycloak(page);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  // Produto real no catálogo — preço redondo para a asserção do total da Proposta ficar exata.
  await page.goto("/app/products");
  await page.getByRole("button", { name: "+ Produto" }).click();
  await page.locator("#product-code").fill(productCode);
  await page.locator("#product-name").fill(productName);
  await page.locator("#product-price").fill("100,00");
  await page.getByRole("button", { name: "Criar produto" }).click();
  await expect(page.getByText(productName)).toBeVisible();

  // Empresa + oportunidade reais.
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);
  const companyUrl = page.url();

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

  // Aba "Produtos" da Oportunidade 360 — começa vazia de verdade, sem fixture.
  await page.getByRole("tab", { name: "Produtos" }).click();
  await expect(page.getByText("Nenhum produto vinculado ainda")).toBeVisible();

  await page.getByRole("button", { name: "+ Produto" }).click();
  await page.locator("#opportunity-product-product").click();
  await page.getByRole("option", { name: `${productCode} — ${productName}` }).click();
  await page.locator("#opportunity-product-quantity").fill("2");
  // Preço estimado herdado do catálogo (100,00) — deixado como veio, testa o default real.
  await page.getByRole("button", { name: "Salvar" }).click();
  const draftRow = page.getByTestId("opportunity-product-row");
  await expect(draftRow).toBeVisible();
  await expect(draftRow.getByText(productName)).toBeVisible();
  await expect(draftRow.getByText("Rascunho", { exact: true })).toBeVisible();

  // Promove — cria Proposta real (POST /proposals), preço vem do catálogo no momento da
  // promoção, quantidade 2 × R$ 100,00 = R$ 200,00.
  await page.getByTestId("opportunity-products-promote").click();
  await expect(page.getByText(/Virou Proposta v1/)).toBeVisible();

  await page.getByRole("tab", { name: "Propostas" }).click();
  await expect(page.getByText(/Proposta v1 · R\$\s*200,00/)).toBeVisible();

  // Histórico read-only: nem Editar nem Remover aparecem mais para o item promovido.
  await page.getByRole("tab", { name: "Produtos" }).click();
  await expect(page.getByRole("button", { name: "Editar" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remover" })).toHaveCount(0);

  // Aba "Produtos" da Empresa 360 — vínculo SEPARADO, sem botão de promoção nenhum.
  await page.goto(companyUrl);
  await page.getByRole("tab", { name: "Produtos" }).click();
  await expect(page.getByText("Nenhum produto vinculado ainda")).toBeVisible();

  await page.getByRole("button", { name: "+ Produto" }).click();
  await page.locator("#company-product-product").click();
  await page.getByRole("option", { name: `${productCode} — ${productName}` }).click();
  await page.locator("#company-product-quantity").fill("5");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText(productName)).toBeVisible();
  await expect(page.getByText(/Qtd\. 5\.00/)).toBeVisible();
  await expect(page.getByTestId("opportunity-products-promote")).toHaveCount(0);
  await expect(page.getByText(/Promover a Proposta/)).toHaveCount(0);
});
