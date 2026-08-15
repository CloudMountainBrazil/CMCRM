import { test, expect } from "@playwright/test";
import { loginViaKeycloak } from "./support/keycloak-login.js";

/**
 * Fase 0 (doc 10 §3): "logar de verdade com um usuário real criado no Keycloak" — este
 * teste dirige o navegador real pelo fluxo OIDC completo (Authorization Code + PKCE)
 * contra o Keycloak real de infra/keycloak, não um mock de formulário local (diferente do
 * `/login` do protótipo Gate D). Requer `pnpm --filter web dev`, `pnpm --filter api dev` e
 * o Keycloak/Postgres reais de pé, com o tenant seedado (packages/db seed:dev-tenant +
 * infra/keycloak bootstrap). Fluxo identity-first (feature Organizations, ADR 0004 §3.3) —
 * usuário e senha em duas telas separadas — e o segundo fator, quando a conta tem MFA
 * (Fase 14, doc 14 §8), ficam dentro de `loginViaKeycloak`.
 *
 * Fase 14 (item 59, achado incidental desta fase): a rota-índice `/app` deixou de ter
 * `<h1>Visão geral</h1>` — desde a Fase 6 (doc 14), "Meu Dia" é o centro de operação e é
 * para lá que `/app` redireciona (`/app/today`). Este teste afirmava o texto antigo e a
 * prova de dado real vivia num `<dl>` que não existe mais nessa página; corrigido aqui
 * para o real, provado contra a instância viva — "CMCRM Dev" (nome da organização) segue
 * visível, e o ranking do Meu Dia mostra valor formatado (R$) vindo de consulta real, não
 * um placeholder.
 */
const email = process.env.DEV_USER_EMAIL;
const password = process.env.DEV_USER_PASSWORD;

test("login real via Keycloak chega ao App Shell com sessão/tenant reais", async ({ page }) => {
  test.skip(!email || !password, "DEV_USER_EMAIL/DEV_USER_PASSWORD ausentes no ambiente do teste");

  await loginViaKeycloak(page, email!, password!);

  await page.waitForURL(/\/app(\/today)?$/);
  await expect(page.getByRole("heading", { name: "Meu Dia", level: 1 })).toBeVisible();

  // Prova visível de ponta a ponta: dado real lido do Postgres sob RLS, não um placeholder.
  await expect(page.getByText("CMCRM Dev").first()).toBeVisible();
  await expect(page.getByText(/R\$\s?[\d.,]+/).first()).toBeVisible();
});
