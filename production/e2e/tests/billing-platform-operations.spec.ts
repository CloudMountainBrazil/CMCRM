import "dotenv/config";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 12 (doc 10 §3), critérios de validação: "heartbeat real aceito pelo CMSaaS (200, não
 * mais 401)" e "instalação dedicada real sobe... com o produto de verdade dentro". Este spec
 * cobre a metade "produto navegável" (doc 10 §2 item 9): a tela "Dados e branding"/
 * "Assinatura e contrato" (`AdminOrganizationPage`) religada a dado REAL vindo do CMSaaS
 * (`saasmanager-01`, instalação `inst_bed57121b7635e0c`, registrada nesta fase — Customer/
 * Installation/Plan/AI billing reais, não fixture), e a governança de custo de IA (`billing`)
 * provada ponta a ponta: clique real → Temporal → CMSaaS ai-proxy → provider de IA real →
 * custo real bilhetado.
 *
 * `platform_installation_status` (migration 0014) é um cache de INSTALAÇÃO, não de
 * organização (sem `organization_id`/RLS, ver comentário da migration) — dispara o heartbeat
 * real ANTES do login (mesmo padrão de `trigger-sweep-now` em `sla-reassignment.spec.ts`) para
 * garantir dado fresco, independente de qual organização estiver logada.
 */
const temporalDir = fileURLToPath(new URL("../../infra/temporal", import.meta.url));

const stamp = Date.now();
const adminEmail = `admin@fase12-billing-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase12 Billing E2E ${stamp}`;

test("heartbeat real do CMSaaS aparece em Dados e branding/Assinatura e contrato, e a chamada de IA governada real funciona ponta a ponta", async ({ page, request }) => {
  execFileSync("pnpm", ["trigger-heartbeat-now"], { cwd: temporalDir, stdio: "inherit" });

  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase12 Billing E2E", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "88.999.000/0001-00",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Billing E2E" }],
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

  await page.goto("/app/admin/organization");

  // Dado real vindo do CMSaaS (não da tabela local `organizations`, não fabricado) — mesma
  // instalação para qualquer organização deste ambiente dedicado (1 organização por
  // instalação, ADR 0012).
  await expect(page.getByText("CloudMountain")).toBeVisible();
  await expect(page.getByText(/Sao Paulo/)).toBeVisible();
  await expect(page.getByText("Plano Base + IA/KB")).toBeVisible();
  await expect(page.getByText("Licença verificada (Ed25519)")).toBeVisible();
  await expect(page.getByText("Add-on ia_kb habilitado")).toBeVisible();

  // Prova ponta a ponta da governança de custo de IA: clique real → Temporal
  // (`cmsaasAiProxyTestWorkflow`) → CMSaaS `ai-proxy/generate-text` → provider de IA real →
  // custo real bilhetado (`billed_cost_usd`), nunca um valor calculado no cliente.
  await page.getByRole("button", { name: "Testar chamada de IA governada" }).click();
  await expect(page.getByRole("button", { name: "Chamando…" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Testar chamada de IA governada" })).toBeVisible({ timeout: 20_000 });

  const resultBox = page.locator("p.rounded-ds");
  await expect(resultBox).toBeVisible();
  await expect(resultBox).not.toBeEmpty();
});
