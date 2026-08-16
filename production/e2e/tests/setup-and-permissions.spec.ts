import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 1 (doc 10 §3): os 2 critérios de validação da fase, num único fluxo real de ponta a
 * ponta — nada mockado, nenhum MSW: (1) "um tenant novo criado do zero pela UI de Setup
 * real persiste no Postgres"; (2) "permissões aplicadas de verdade — usuário sem permissão
 * recebe 403 real do backend, não só esconder botão no frontend" (doc 00 §5 regra 3).
 *
 * A troca de senha temporária forçada (Keycloak UPDATE_PASSWORD required action, disparada
 * porque o convite real usa `credentials:[{temporary:true}]`) é resolvida de forma genérica
 * por `input[type="password"]` — não depende dos ids específicos do tema do Keycloak, só do
 * atributo HTML padrão que todo formulário de senha usa, então sobrevive a troca de tema.
 */
const stamp = Date.now();
// Domínio do e-mail do admin vira o domínio verificado da Keycloak Organization
// (achado real desta fase, doc 10 §6): precisa ser único por tenant/execução — Keycloak
// rejeita 2 organizations com o mesmo domínio ("Domain X is already linked to another
// organization"). Em produção real isso só colide se 2 empresas diferentes tentassem
// instalar usando e-mail do MESMO domínio (ex. 2 tenants ambos com admin em @gmail.com) —
// limitação conhecida, registrada no doc 10 §6, não corrigida nesta fase.
const adminEmail = `admin@fase1-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase1 E2E ${stamp}`;
const teamName = "Equipe E2E";
const invitedEmail = `member+${stamp}@fase1-e2e.test`;
const invitedName = "Membro E2E";
const newPasswordAfterForce = "NovaSenha456!";

test("tenant novo criado pela UI de Setup persiste no Postgres, e usuário sem permissão recebe 403 real do backend", async ({ page }) => {
  // 1. Wizard de Setup real — cria organização + admin + equipe do zero.
  await page.goto("/setup/welcome");
  await page.getByRole("button", { name: "Começar" }).click();
  await page.getByRole("button", { name: "Continuar" }).click();

  await page.locator("#admin-nome").fill("Admin E2E");
  await page.locator("#admin-email").fill(adminEmail);
  await page.locator("#admin-senha").fill(adminPassword);
  await page.locator("#admin-confirmar").fill(adminPassword);
  await page.getByRole("button", { name: "Continuar" }).click();

  await page.locator("#org-nome").fill(orgDisplayName);
  await page.locator("#org-razao").fill(`${orgDisplayName} Ltda`);
  await page.locator("#org-cnpj").fill("11.222.333/0001-44");
  await page.getByRole("button", { name: "Continuar" }).click();

  await page.locator('input[placeholder="Nome da equipe"]').first().fill(teamName);
  await page.getByRole("button", { name: "Concluir instalação" }).click();
  await page.waitForURL(/\/login$/, { timeout: 20_000 });

  // 2. Login real como o novo administrador (Authorization Code + PKCE, Keycloak real).
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  // Critério 1: persistiu no Postgres — lido de volta pela API real, sob RLS do novo tenant.
  await expect(page.locator("aside").getByText(orgDisplayName)).toBeVisible();

  // 3. Convite real de um segundo usuário, perfil "Visualizador" (sem permissão de administração).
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
  expect(temporaryPassword).toBeTruthy();
  await page.getByRole("button", { name: "Concluir" }).click();

  await expect(page.getByText(invitedName)).toBeVisible();
  await expect(page.getByText("Convite pendente")).toBeVisible();

  // 4. Logout do admin, login real como o usuário convidado (não-admin).
  await page.getByRole("button", { name: "Menu do usuário" }).click();
  await page.getByRole("menuitem", { name: "Sair" }).click();
  await page.waitForURL(/\/login$/);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(invitedEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(temporaryPassword!);
  await page.locator("#kc-login").click();

  // Senha temporária -> Keycloak exige troca antes de liberar o login.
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

  // Critério 2: 403 REAL do backend (OrgAdminGuard), não esconder botão no frontend.
  const forbidden = await page.request.post(`${apiBase}/teams`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: { name: "Equipe Bloqueada" },
  });
  expect(forbidden.status()).toBe(403);

  // Sanidade: o guard só bloqueia escrita administrativa, não todo acesso do usuário.
  const allowedRead = await page.request.get(`${apiBase}/users`, { headers: { Authorization: `Bearer ${accessToken}` } });
  expect(allowedRead.status()).toBe(200);
});
