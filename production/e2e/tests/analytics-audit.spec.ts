import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 11 (doc 10 §3): critério de validação central — uma ação real de negócio (editar uma
 * empresa) gera uma linha real em `audit_log` (gravada pelo trigger de banco
 * `audit_log_capture()`, migration 0013), visível de verdade em `/app/admin/audit-trail`
 * (restrito a `org_admin`, ver `AuditController`). Também confirma que `/app/reports` mostra
 * números reais que refletem o dado criado neste teste (não estático) — mesmo padrão de
 * bootstrap+login real de `companies-people.spec.ts`.
 */
const stamp = Date.now();
const adminEmail = `admin@fase11-analytics-audit-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase11 AnalyticsAudit E2E ${stamp}`;
const companyName = `Empresa Analytics Audit E2E ${stamp}`;

async function loginAsAdmin(page: import("@playwright/test").Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);
}

test("edição real de empresa gera linha real de auditoria e Relatórios mostra dado real (não estático)", async ({ page, request }) => {
  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase11 Analytics Audit E2E", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "55.666.777/0001-22",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Analytics Audit E2E" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await loginAsAdmin(page);

  // --- Relatórios ANTES: organização nova, ainda sem empresa cadastrada. ---
  await page.goto("/app/reports");
  await expect(page.getByText(/0 oportunidades abertas em 0 empresas cadastradas\./)).toBeVisible();

  // --- Cria e edita uma empresa real (gera 1 linha 'insert' + 1 linha 'update' em audit_log). ---
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: companyName })).toBeVisible();

  await page.getByRole("button", { name: "Editar" }).click();
  await page.locator("#edit-company-next").fill("Ligar para negociar contrato");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(page.getByText("Ligar para negociar contrato")).toBeVisible();

  // --- Relatórios DEPOIS: número real refletindo a empresa criada (não estático). ---
  await page.goto("/app/reports");
  await expect(page.getByText(/0 oportunidades abertas em 1 empresas? cadastradas?\./)).toBeVisible();

  // --- Trilha de auditoria geral: a edição real da empresa aparece de verdade. ---
  await page.goto("/app/admin/audit-trail");
  await page.getByRole("combobox", { name: "Filtrar por tabela" }).click();
  await page.getByRole("option", { name: "Empresas" }).click();
  await expect(page.getByText("companies").first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Edição" })).toBeVisible();
  await expect(page.getByText(/campo\(s\) alterado\(s\)/)).toBeVisible();

  await page.getByRole("combobox", { name: "Filtrar por ação" }).click();
  await page.getByRole("option", { name: "Criação" }).click();
  await expect(page.getByRole("cell", { name: "Criação" })).toBeVisible();
});
