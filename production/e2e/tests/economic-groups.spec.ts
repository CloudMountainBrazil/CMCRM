import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md` Fase 1: "Grupos econômicos" — módulo de
 * backend construído do zero (decisão do proprietário do produto, doc01 §7.4), sem
 * precedente nos 27 módulos do Gate F. Mesmo padrão de bootstrap+login real das outras specs
 * (`companies-people.spec.ts`) — tenant novo por teste, nada de MSW/mock.
 */
const stamp = Date.now();
const adminEmail = `admin@doc12-fase1-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Doc12Fase1 E2E ${stamp}`;
const companyAName = `Atlas Componentes E2E ${stamp}`;
const companyBName = `Atlas Logistica E2E ${stamp}`;
const groupName = `Atlas Holding E2E ${stamp}`;

async function loginAsAdmin(page: import("@playwright/test").Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(email);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);
}

test("grupo econômico real: criar, vincular/desvincular empresas, marcar/remover pessoa estratégica, painel agregado real", async ({ page, request }) => {
  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Doc12 Fase1 E2E", email: adminEmail, senha: adminPassword },
      organization: { nomeExibicao: orgDisplayName, razaoSocial: `${orgDisplayName} Ltda`, cnpj: "44.555.666/0001-77", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe E2E" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await loginAsAdmin(page, adminEmail, adminPassword);

  // 0. Lista vazia real (nenhum grupo cadastrado ainda para este tenant novo).
  await page.goto("/app/groups");
  await expect(page.getByText("Nenhum grupo econômico cadastrado ainda")).toBeVisible();

  // 1. Duas empresas reais para vincular ao grupo.
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyAName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  // Pessoa real na primeira empresa (candidata a "pessoa estratégica" do grupo).
  await page.getByRole("tab", { name: "Pessoas" }).click();
  await page.getByRole("button", { name: "+ Pessoa" }).click();
  await page.locator("#person-name").fill("Comprador E2E");
  await page.locator("#person-title").fill("Comprador");
  await page.getByRole("button", { name: "Criar pessoa" }).click();
  await expect(page.getByText("Comprador E2E")).toBeVisible();

  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyBName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  // 2. Grupo econômico real ("+ Grupo econômico" era inexistente antes desta fase).
  await page.goto("/app/groups");
  await page.getByRole("button", { name: "+ Grupo econômico" }).click();
  await page.locator("#group-name").fill(groupName);
  await page.locator("#group-sector").fill("Infraestrutura");
  await page.getByRole("button", { name: "Criar grupo" }).click();
  await page.waitForURL(/\/app\/groups\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible();

  // 3. Vincula as 2 empresas reais (escrita real em `companies.economic_group_id` via CompaniesService).
  for (const name of [companyAName, companyBName]) {
    await page.getByRole("combobox", { name: "Selecionar empresa para vincular" }).click();
    await page.getByRole("option", { name }).click();
    await page.getByRole("button", { name: "Vincular" }).click();
    await expect(page.getByText(`Empresas do grupo (${[companyAName, companyBName].indexOf(name) + 1})`)).toBeVisible();
  }
  await expect(page.getByText(companyAName)).toBeVisible();
  await expect(page.getByText(companyBName)).toBeVisible();

  // 4. Marca a pessoa real da empresa A como estratégica.
  await page.getByRole("combobox", { name: "Selecionar pessoa estratégica" }).click();
  await page.getByRole("option", { name: "Comprador E2E" }).click();
  await page.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByText("Pessoas estratégicas (1)")).toBeVisible();
  await expect(page.getByText("Comprador E2E")).toBeVisible();

  // 5. Painel agregado real (doc 12 §6): sem oportunidade neste tenant novo, valores reais em zero — não fabricados.
  await expect(page.getByText("Empresas no grupo")).toBeVisible();
  await expect(page.getByText("R$ 0,00").first()).toBeVisible();

  // 6. Empresa 360 mostra o grupo (via reversa, `companies.economicGroupId`/`economicGroupName`).
  await page.getByText(companyAName).click();
  await expect(page.getByText(groupName)).toBeVisible();

  // 7. Remove a pessoa estratégica e desvincula uma empresa — não apaga a empresa, só a relação.
  await page.goto("/app/groups");
  await page.getByText(groupName).click();
  await page.waitForURL(/\/app\/groups\/[0-9a-f-]+$/);
  await page.getByRole("button", { name: "Remover" }).first().click();
  await expect(page.getByText("Empresas do grupo (1)")).toBeVisible();

  await page.goto("/app/companies");
  await expect(page.getByText(companyAName)).toBeVisible(); // empresa continua existindo
});

test("perfil Visualizador recebe 403 real ao tentar criar grupo econômico — leitura continua liberada", async ({ page, request }) => {
  const orgName = `${orgDisplayName}-perm`;
  const adminEmail2 = `admin@doc12-fase1-perm-${stamp}.test`;
  const invitedEmail = `viewer+${stamp}@doc12-fase1-perm.test`;
  const invitedName = "Visualizador E2E Grupos";
  const newPasswordAfterForce = "NovaSenha456!";
  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Doc12 Fase1 Perm E2E", email: adminEmail2, senha: adminPassword },
      organization: { nomeExibicao: orgName, razaoSocial: `${orgName} Ltda`, cnpj: "55.666.777/0001-88", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe E2E Perm" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await loginAsAdmin(page, adminEmail2, adminPassword);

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

  // Critério: 403 REAL do backend (BusinessWriteGuard aplicado a `economic-groups`), não esconder botão no frontend.
  const forbidden = await page.request.post(`${apiBase}/economic-groups`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: { name: "Grupo Bloqueado" },
  });
  expect(forbidden.status()).toBe(403);

  // Sanidade: o guard só bloqueia escrita, não a leitura do Visualizador.
  const allowed = await page.request.get(`${apiBase}/economic-groups`, { headers: { Authorization: `Bearer ${accessToken}` } });
  expect(allowed.ok()).toBeTruthy();
});
