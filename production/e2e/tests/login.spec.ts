import { test, expect } from "@playwright/test";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * O login real de ponta a ponta: dirige o navegador pela tela de entrada do PRODUTO e chega ao
 * App Shell com sessão e tenant reais.
 *
 * Fase 0 (doc 10 §3) pedia "logar de verdade com um usuário real" — contra o Keycloak real, que
 * era quem servia a tela. F4 do doc 17 (01/09/2026) trouxe a autenticação para dentro do CMCRM e
 * F5 tirou o Keycloak do caminho: o critério é o mesmo, o caminho é o do produto
 * (`#login-email`/`#login-senha`, via `helpers/login.ts`).
 *
 * O segundo fator saiu junto. Ele era do provedor (required action `CONFIGURE_TOTP` no realm), e
 * o MFA da autenticação própria é pendência registrada do doc 22 — quando existir, será do
 * produto, e ganha spec próprio em vez de voltar por dentro deste.
 */

/**
 * Doc 19 Fase 2: este spec se pulava sozinho em toda execução porque as duas variáveis viviam
 * num arquivo que o `playwright.config.ts` não lia — o "1 skipped" do relatório desde a Fase 0.
 * F5 do doc 17: elas passaram para o `e2e/.env`, que o config já carrega. A guarda continua
 * aqui como rede para quem rodar a suíte fora deste ambiente, não como o estado normal.
 */
const email = process.env.DEV_USER_EMAIL;
const password = process.env.DEV_USER_PASSWORD;

test("login real chega ao App Shell com sessão/tenant reais", async ({ page }) => {
  test.setTimeout(90_000);
  test.skip(!email || !password, "DEV_USER_EMAIL/DEV_USER_PASSWORD ausentes no ambiente do teste");

  await irParaLogin(page);
  await entrarComCredencial(page, email!, password!);

  /**
   * Doc 19 Fase 2 — o destino também mudou enquanto este spec dormia. Ele esperava parar em
   * `/app` e encontrar um `<h1>Visão geral</h1>` com uma `<dl>` de prova de sessão (token,
   * `org_id`, resultado de um `SELECT 1` sob RLS). O commit `bf14c9d` removeu esse painel de
   * depuração e fez `/app` redirecionar para `/app/today`: a tela que a asserção procurava não
   * existe mais há fases. O spec continuou "verde" o tempo todo porque nunca chegou a rodar.
   *
   * O critério original está preservado, apenas medido onde a informação vive hoje: a sessão é
   * real (o App Shell montou e o guard deixou passar) e o tenant é real (o nome da organização
   * vem do banco, sob RLS, e aparece no próprio chrome do app).
   */
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Meu Dia" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("CMCRM Dev").first()).toBeVisible();
});
