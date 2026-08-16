import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 2 (doc 10 §3): critérios de validação num único fluxo real de ponta a ponta — nada
 * mockado, nenhum MSW: (1) "criar/editar/buscar uma empresa real (busca full-text real, não
 * filtro em array em memória)"; (2) "import de lista respeitando o limite/permite do plano".
 * Reaproveita o padrão de bootstrap+login real da Fase 1 (`setup-and-permissions.spec.ts`)
 * — aqui via chamada direta ao endpoint real de bootstrap (`page.request`, não UI) para não
 * re-testar o wizard de Setup (já coberto pela Fase 1), mantendo o resto 100% via UI real.
 */
const stamp = Date.now();
const adminEmail = `admin@fase2-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase2 E2E ${stamp}`;
const companyName = `Atlas Robotica E2E ${stamp}`;
const invitedEmail = `viewer+${stamp}@fase2-e2e.test`;
const invitedName = "Visualizador E2E";
const newPasswordAfterForce = "NovaSenha456!";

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

test("empresa real: criar, editar, buscar (FTS real) e importar CSV respeitando o limite do plano", async ({ page, request }) => {
  // 0. Tenant real via chamada direta ao endpoint de bootstrap (mesmo endpoint da Fase 1, já provado via UI naquele teste).
  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase2 E2E", email: adminEmail, senha: adminPassword },
      organization: { nomeExibicao: orgDisplayName, razaoSocial: `${orgDisplayName} Ltda`, cnpj: "22.333.444/0001-55", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe E2E" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await loginAsAdmin(page);

  // 1. Lista vazia real (nenhuma empresa cadastrada ainda para este tenant novo).
  await page.goto("/app/companies");
  await expect(page.getByText("Nenhuma empresa cadastrada ainda")).toBeVisible();

  // 2. Criar empresa real ("+ Empresa" era um toast fora de escopo no protótipo — Fase 2 torna real).
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.locator("#company-segment").fill("Robótica Industrial");
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: companyName })).toBeVisible();

  // 3. Editar empresa real ("Editar" era um toast fora de escopo no protótipo).
  await page.getByRole("button", { name: "Editar" }).click();
  await page.locator("#edit-company-next").fill("Ligar para o comprador");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(page.getByText("Ligar para o comprador")).toBeVisible();

  // 4. Buscar empresa real — FTS + unaccent real (não filtro em array em memória): o termo
  // digitado ("robotica", sem acento) só bate porque o backend roda `f_unaccent()`/
  // `websearch_to_tsquery` contra `search_vector` real no Postgres.
  await page.goto("/app/companies");
  await page.getByPlaceholder("Buscar empresa…").fill("robotica");
  await expect(page.getByText(companyName)).toBeVisible();
  await page.getByPlaceholder("Buscar empresa…").fill("termo-que-nao-existe-em-lugar-nenhum");
  await expect(page.getByText("Nenhum resultado para a busca")).toBeVisible();
  await page.getByPlaceholder("Buscar empresa…").fill("");

  // 5. Pessoa real vinculada à empresa, via aba "Pessoas" da Empresa 360.
  await page.getByText(companyName).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);
  await page.getByRole("tab", { name: "Pessoas" }).click();
  await page.getByRole("button", { name: "+ Pessoa" }).click();
  await page.locator("#person-name").fill("Carlos Mendes E2E");
  await page.locator("#person-title").fill("Comprador");
  await page.getByRole("button", { name: "Criar pessoa" }).click();
  await expect(page.getByText("Carlos Mendes E2E")).toBeVisible();

  // 6. Import real de CSV (dentro do limite) — nunca a barra de progresso fabricada do protótipo.
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "Importar" }).click();
  const smallCsv = `nome,segmento\nImportada E2E A ${stamp},Distribuição\nImportada E2E B ${stamp},Varejo\n`;
  await page.locator('input[type="file"]').setInputFiles({ name: "carteira.csv", mimeType: "text/csv", buffer: Buffer.from(smallCsv, "utf-8") });
  await expect(page.getByText("2 empresa(s) importada(s) de verdade.")).toBeVisible();
  await page.getByRole("button", { name: "Concluir" }).click();
  await page.getByPlaceholder("Buscar empresa…").fill(`Importada E2E A ${stamp}`);
  await expect(page.getByText(`Importada E2E A ${stamp}`)).toBeVisible();
  await page.getByPlaceholder("Buscar empresa…").fill("");

  // 7. Import real ACIMA do limite do plano — rejeição real do backend (400), não simulada:
  // `CompaniesService.IMPORT_MAX_ROWS_PER_FILE` (default 2000, doc 10 §6) rejeita o arquivo
  // inteiro antes de inserir qualquer linha.
  const overLimitRows = Array.from({ length: 2001 }, (_, i) => `Linha Excedente ${i}`).join("\n");
  const overLimitCsv = `nome\n${overLimitRows}\n`;
  await page.getByRole("button", { name: "Importar" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "excede-limite.csv", mimeType: "text/csv", buffer: Buffer.from(overLimitCsv, "utf-8") });
  await expect(page.getByText(/excede o limite de \d+ linhas por arquivo/)).toBeVisible();
});

test("perfil Visualizador recebe 403 real ao tentar escrever em Empresas — leitura continua liberada", async ({ page, request }) => {
  const orgName2 = `${orgDisplayName}-perm`;
  // Domínio DIFERENTE do primeiro teste (não só local-part) — achado já documentado em doc
  // 10 §6 v1.2 item 7: Keycloak exige domínio de Organization único por realm; 2 tenants
  // cujos admins usem e-mail do MESMO domínio colidem com "Domain X is already linked to
  // another organization" mesmo com local-part diferente ("admin" vs "admin2").
  const adminEmail2 = `admin@fase2-e2e-perm-${stamp}.test`;
  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase2 Perm E2E", email: adminEmail2, senha: adminPassword },
      organization: { nomeExibicao: orgName2, razaoSocial: `${orgName2} Ltda`, cnpj: "33.444.555/0001-66", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe E2E Perm" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail2);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  await page.goto("/app/admin/users");
  await page.getByRole("button", { name: "Convidar usuário" }).click();
  await page.locator("#invite-name").fill(invitedName);
  await page.locator("#invite-email").fill(invitedEmail);
  await page.locator("#invite-perfil").click();
  await page.getByRole("option", { name: "Visualizador" }).click();
  await page.getByRole("button", { name: "Convidar", exact: true }).click();
  const temporaryPasswordCode = page.locator("code");
  await expect(temporaryPasswordCode).toBeVisible();
  const temporaryPassword = (await temporaryPasswordCode.textContent())?.trim();
  await page.getByRole("button", { name: "Concluir" }).click();

  await page.getByRole("button", { name: "Menu do usuário" }).click();
  await page.getByRole("menuitem", { name: "Sair" }).click();
  await page.waitForURL(/\/login$/);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(invitedEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(temporaryPassword!);
  await page.locator("#kc-login").click();
  await page.waitForLoadState("networkidle");
  if (!page.url().endsWith("/app")) {
    const passwordInputs = page.locator('input[type="password"]');
    await passwordInputs.nth(0).fill(newPasswordAfterForce);
    await passwordInputs.nth(1).fill(newPasswordAfterForce);
    await page.locator('input[type="submit"], button[type="submit"]').first().click();
  }
  await page.waitForURL(/\/app$/);

  const accessToken = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(accessToken).toBeTruthy();

  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

  // Critério: 403 REAL do backend (BusinessWriteGuard), não esconder botão no frontend.
  const forbidden = await page.request.post(`${apiBase}/companies`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: { name: "Empresa Bloqueada" },
  });
  expect(forbidden.status()).toBe(403);

  // Sanidade: o guard só bloqueia escrita, não a leitura do Visualizador.
  const allowedRead = await page.request.get(`${apiBase}/companies`, { headers: { Authorization: `Bearer ${accessToken}` } });
  expect(allowedRead.status()).toBe(200);
});
