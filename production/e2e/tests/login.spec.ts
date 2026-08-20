import { test, expect } from "@playwright/test";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Fase 0 (doc 10 §3): "logar de verdade com um usuário real criado no Keycloak" — este
 * teste dirige o navegador real pelo fluxo OIDC completo (Authorization Code + PKCE)
 * contra o Keycloak real de infra/keycloak, não um mock de formulário local (diferente do
 * `/login` do protótipo Gate D). Requer `pnpm --filter web dev`, `pnpm --filter api dev` e
 * o Keycloak/Postgres reais de pé, com o tenant seedado (packages/db seed:dev-tenant +
 * infra/keycloak bootstrap).
 *
 * Fase 1 (doc 10 §6): App Shell ganhou chrome persistente (`AppShellLayout`, nav +
 * `<Outlet/>`) — o texto "App Shell (Fase 0)" saiu do header; a asserção abaixo foi
 * atualizada para o novo `<h1>Visão geral</h1>` da rota-índice `/app`, sem perder o
 * critério original (organização/tenant real visível, SELECT 1 sob RLS).
 */
/**
 * Doc 19 Fase 2: estas duas variáveis vivem em `infra/keycloak/.env`, arquivo que o
 * `playwright.config.ts` não lia — então o `test.skip` abaixo disparava em TODA execução, e
 * este spec era o "1 skipped" que acompanhava o relatório da suíte desde a Fase 0. O teste
 * que prova o login real de ponta a ponta nunca tinha rodado. O config passou a carregar as
 * duas (e só as duas); a guarda continua aqui como rede para quem rodar a suíte fora deste
 * ambiente, não como o estado normal das coisas.
 */
const email = process.env.DEV_USER_EMAIL;
const password = process.env.DEV_USER_PASSWORD;

test("login real via Keycloak chega ao App Shell com sessão/tenant reais", async ({ page }) => {
  test.skip(!email || !password, "DEV_USER_EMAIL/DEV_USER_PASSWORD ausentes no ambiente do teste");

  // A partir daqui a página é servida pelo Keycloak real (tela hospedada de login).
  // Achado real: o realm usa fluxo identity-first (feature Organizations, ver ADR 0004
  // §3.3) — usuário e senha ficam em duas telas separadas, não um único formulário.
  await irParaLoginDoKeycloak(page);
  await page.locator("#username").fill(email!);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(password!);
  await page.locator("#kc-login").click();

  await page.waitForURL(/\/app$/);
  await expect(page.getByRole("heading", { name: "Visão geral" })).toBeVisible();

  // Prova visível de ponta a ponta: dado real lido do Postgres sob RLS, não um placeholder.
  const dl = page.locator("dl");
  await expect(dl.getByText("CMCRM Dev")).toBeVisible();
  await expect(dl).toContainText("1"); // resultado do SELECT 1 sob RLS
});
