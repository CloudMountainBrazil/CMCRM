import { test, expect } from "@playwright/test";
import { irParaLoginDoKeycloak } from "./helpers/login.js";
import { base32ToBytes, codigoTotpInedito } from "./helpers/totp.js";

/**
 * Fase 0 (doc 10 §3): "logar de verdade com um usuário real criado no Keycloak" — este
 * teste dirige o navegador real pelo fluxo OIDC completo (Authorization Code + PKCE)
 * contra o Keycloak real de infra/keycloak, não um mock de formulário local (diferente do
 * `/login` do protótipo Gate D). Requer `pnpm --filter web dev`, `pnpm --filter api dev` e
 * o Keycloak/Postgres reais de pé, com o tenant seedado (packages/db seed:dev-tenant +
 * infra/keycloak bootstrap).
 *
 * Fase 1 (doc 10 §6): App Shell ganhou chrome persistente (`AppShellLayout`, nav +
 * `<Outlet/>`) — o texto "App Shell (Fase 0)" saiu do header.
 *
 * Doc 19 Fase 2: este spec **nunca havia rodado** (ver o bloco abaixo), e ao ser destravado
 * revelou três coisas que mudaram no produto enquanto ele dormia — a tela de destino, o
 * segundo fator da conta de referência e o formato do formulário de login. Cada uma está
 * anotada no ponto em que aparece. O critério original permanece o mesmo: logar de verdade
 * contra o Keycloak real, com organização/tenant real visível no fim.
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
  /**
   * Folga para `codigoTotpInedito`: se outro spec já consumiu o código desta janela, ele espera
   * a próxima antes de submeter. Com os 30s padrão o teste morreria durante a espera — pela
   * proteção que existe para fazê-lo passar.
   */
  test.setTimeout(90_000);
  test.skip(!email || !password, "DEV_USER_EMAIL/DEV_USER_PASSWORD ausentes no ambiente do teste");

  // A partir daqui a página é servida pelo Keycloak real (tela hospedada de login).
  //
  // Doc 19 Fase 2 — este comentário dizia que "o realm usa fluxo identity-first (feature
  // Organizations, ver ADR 0004 §3.3) — usuário e senha ficam em duas telas separadas, não um
  // único formulário". Não ficam: a tela servida é `login.ftl` (`data-page-id=login-login`)
  // com `#username` e `#password` no MESMO formulário, verificado no HTML servido e na captura
  // do "antes" desta fase. As duas linhas de `fill` + `click` que o resto da suíte usa
  // submetem o formulário uma primeira vez com a senha vazia, colhem "Nome de usuário ou senha
  // inválida" e só entram na segunda — uma falha de autenticação real por login, contra um
  // realm com proteção de força bruta ligada (ver §5.2.10 do doc 19). Aqui é uma submissão só.
  await irParaLoginDoKeycloak(page);
  await page.locator("#username").fill(email!);
  await page.locator("#password").fill(password!);
  await page.locator("#kc-login").click();

  /**
   * Doc 19 Fase 2 — e este é o motivo pelo qual destravar o spec (§5.2.1) importou: enquanto
   * ele se pulava sozinho, a conta de referência GANHOU segundo fator. `admin@cmcrm-dev.test`
   * passou a ter TOTP na Fase 3 do doc 18, e o `DEV_USER_OTP_SECRET` no `.env` do e2e existe
   * exatamente para isto — estava lá, sem ninguém usando. Sem este passo o teste para na tela
   * do código e morre por timeout, que foi como a primeira execução real dele terminou.
   *
   * A verificação é condicional porque o segundo fator é do AMBIENTE, não do produto: numa
   * instalação onde a conta de referência não tenha TOTP, a tela não aparece e o login segue
   * direto. Se ela aparecer sem o segredo configurado, o teste falha dizendo o que falta em
   * vez de estourar o cronômetro.
   */
  const otpSecret = process.env.DEV_USER_OTP_SECRET;
  /**
   * Fase 4 do doc 21 — `isVisible({ timeout })` NÃO espera. É uma consulta ao estado do
   * instante: o `timeout` que ela aceita limita a operação, não faz retentativa, e o
   * `.catch(() => false)` de antes tratava "ainda não chegou" e "não existe" como a mesma
   * coisa. Logo depois do clique a página ainda é a de senha, `#otp` não existe, e o bloco
   * inteiro do segundo fator era pulado em silêncio — o teste então morria 30s depois no
   * `waitForURL`, parado na tela do código com o campo vazio, sem erro nenhum do Keycloak
   * (`numFailures: 0` na detecção de ataque confirma que nada chegou a ser submetido). Uma
   * corrida, não uma falha determinística: o mesmo spec passava quando a navegação vencia.
   *
   * `waitFor` é a forma que espera. O `catch` continua existindo, e agora significa só o que
   * deve significar: a tela do segundo fator não apareceu neste ambiente.
   */
  const exigeSegundoFator = await page
    .locator("#otp")
    .waitFor({ state: "visible", timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  if (exigeSegundoFator) {
    expect(
      otpSecret,
      "conta de referência exige TOTP, mas DEV_USER_OTP_SECRET não está no ambiente",
    ).toBeTruthy();
    // Base32, não a string bruta: são dois formatos do mesmo segredo, e este veio do `.env`.
    // Ver o comentário de `base32ToBytes` — a interpretação errada rende "Código autenticador
    // inválido" contra o Keycloak real.
    await page.locator("#otp").fill(await codigoTotpInedito(base32ToBytes(otpSecret!)));
    await page.locator("#kc-login").click();
  }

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
