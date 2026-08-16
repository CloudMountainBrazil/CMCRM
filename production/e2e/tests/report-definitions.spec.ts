import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * doc 12 Fase 19, Parte A — critério de validação real: "usuário monta um relatório manual
 * real (ex. win rate por vendedor em barra), salva, reabre". Organização nova via bootstrap
 * (mesmo padrão de `opportunities-funnel.spec.ts`) com 1 oportunidade real criada na própria
 * sessão para o metric `pipeline_value` (dimensão "estágio") não ficar vazio.
 */
const stamp = Date.now();
const adminEmail = `admin@fase19a-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase19A E2E ${stamp}`;
const companyName = `Empresa Fase19A E2E ${stamp}`;
const opportunityName = `Oportunidade Fase19A E2E ${stamp}`;
const reportName = `Pipeline por estágio E2E ${stamp}`;

test("relatório manual real: montar (métrica/dimensão/tipo de gráfico), salvar e reabrir com dado real", async ({ page, request }) => {
  test.setTimeout(60_000);

  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase19A E2E", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "12.345.678/0001-90",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Fase19A E2E" }],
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

  // Empresa + oportunidade real com valor, para o relatório de pipeline não ficar vazio.
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  await page.goto("/app/opportunities");
  await page.getByRole("button", { name: "+ Oportunidade" }).click();
  await page.locator("#opportunity-name").fill(opportunityName);
  await page.locator("#opportunity-value").fill("250000");
  await page.locator("#opportunity-company").fill(companyName);
  await page.getByRole("button", { name: new RegExp(companyName) }).click();
  await page.getByRole("button", { name: "Criar oportunidade" }).click();
  await expect(page.getByText(opportunityName)).toBeVisible();

  // Motor de relatórios manual (doc 12 §3 Fase 19, Parte A).
  await page.goto("/app/reports");
  await page.getByRole("tab", { name: "Relatório manual" }).click();

  // Métrica default já é "Valor de pipeline aberto"/dimensão "estágio" — troca só o tipo de
  // gráfico para Barra (o wrapper novo desta fase, `MetricBarChart`) e dá nome ao relatório.
  await page.getByRole("combobox", { name: "Tipo de gráfico" }).click();
  await page.getByRole("option", { name: "Barra" }).click();
  await page.locator("#report-name").fill(reportName);

  await page.getByRole("button", { name: "Visualizar" }).click();
  // Tabela real (sempre presente independente do tipo de gráfico) prova que o dado é real,
  // não fixture — o valor da oportunidade recém-criada (R$ 250.000) tem que aparecer.
  await expect(page.getByText("250000", { exact: false }).first()).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Salvar relatório" }).click();
  await expect(page.getByText(reportName)).toBeVisible();

  // Reabertura real: recarrega a página (perde todo estado em memória) e reabre pelo backend.
  await page.reload();
  await page.getByRole("tab", { name: "Relatório manual" }).click();
  await expect(page.getByText(reportName)).toBeVisible();
  await page
    .locator("li", { hasText: reportName })
    .getByRole("button", { name: "Abrir" })
    .click();
  await expect(page.locator("li", { hasText: reportName }).getByText("250000", { exact: false })).toBeVisible({ timeout: 15_000 });
});
