import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { computeTotp } from "./helpers/totp.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Doc 18 Fase 3, item 5 (Alto §4.1 #7) — zero cobertura e2e de MFA/TOTP até esta fase. A
 * memória `feedback_keycloak_totp_seed_via_api_nao_funciona` já provou que semear uma
 * credencial OTP pronta via `partialImport` NÃO autentica de verdade — só o fluxo real de
 * browser (ler o segredo na tela de configuração, calcular o código, submeter) produz uma
 * credencial que funciona. Este spec prova as DUAS metades do ciclo real:
 *
 * 1. Enrollment: organização/admin novos via bootstrap real, a required action
 *    `CONFIGURE_TOTP` é marcada via 1 chamada direta à Admin REST API do Keycloak (não pelo
 *    fluxo normal de criação — hoje nenhum usuário novo nasce com MFA obrigatório), o browser
 *    é dirigido pela tela real de configuração, o segredo real é lido do campo oculto
 *    `#totpSecret` (Keycloak 26.4 — o valor cru já vem no DOM, não precisa clicar em "modo
 *    manual" como versões antigas exigiam) e o código é calculado de verdade (RFC 6238).
 * 2. Enforcement: logout real (menu do usuário → "Sair") e um SEGUNDO login do zero,
 *    provando que a credencial persistiu e o Keycloak realmente exige o código a cada login
 *    — não só na primeira vez.
 *
 * ⚠ Isolamento (instrução do dono desta fase): roda contra o Keycloak REAL deste ambiente de
 * dev (não há segunda instância isolada disponível no `docker-compose.yml` de
 * `infra/keycloak`), mas sempre contra organização/usuário DESCARTÁVEIS criados aqui — nunca
 * contra conta real de cliente. Se este spec ficar instável em execuções futuras (MFA real
 * via Keycloak é conhecidamente mais lento/frágil que o resto da suíte — ver
 * `feedback_aegis_temporal_worker_fragil_e2e_real`), isolar num job de CI dedicado.
 */

const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
const kcBase = process.env.KEYCLOAK_BASE_URL ?? "http://127.0.0.1:8280";
const realm = process.env.KEYCLOAK_REALM ?? "cmcrm";
const stamp = Date.now();

async function getKeycloakAdminToken(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${kcBase}/realms/master/protocol/openid-connect/token`, {
    form: {
      grant_type: "password",
      client_id: "admin-cli",
      username: process.env.KEYCLOAK_ADMIN_USER ?? "",
      password: process.env.KEYCLOAK_ADMIN_PASSWORD ?? "",
    },
  });
  expect(res.ok(), `falha ao obter admin token do Keycloak: ${res.status()} ${await res.text()}`).toBe(true);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function bootstrapOrgAdmin(request: APIRequestContext, email: string): Promise<void> {
  const res = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "MFA E2E", email, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: `MFA E2E ${stamp}`,
        razaoSocial: "MFA E2E Testes LTDA",
        cnpj: "11222333000181",
        pais: "BR",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe MFA" }],
    },
  });
  expect(res.ok(), `bootstrap falhou: ${res.status()} ${await res.text()}`).toBe(true);
}

async function loginPassword(page: Page, email: string): Promise<void> {
  await irParaLoginDoKeycloak(page);
  await page.locator("#username").fill(email);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(E2E_TEST_PASSWORD);
  await page.locator("#kc-login").click();
}

test("MFA/TOTP real: enrollment via browser + segundo login exige o código de novo (doc 18 Fase 3, item 5)", async ({
  page,
  request,
}) => {
  /**
   * Doc 19 Fase 2 — a intermitência deste spec, herdada como pendência da Fase 1 (§5.1.12
   * item 3) e da Fase 0 (`approvals-real-effect:143`), NÃO era do Keycloak nem do TOTP: era
   * orçamento de tempo. O `timeout` global do `playwright.config.ts` é de 30s, e só a espera
   * pela virada da janela TOTP mais abaixo consome de 1s a 31s — sozinha, e antes de somar
   * bootstrap, enrollment, logout e um segundo login inteiro.
   *
   * Medido, não suposto: 11 execuções seguidas com a árvore limpa deram **3 falhas (27%)**,
   * todas com "Test timeout of 30000ms exceeded" — nunca uma asserção — e as 8 que passaram
   * levaram entre 27,4s e 29,5s, ou seja, encostadas no teto. Passar era questão de em que
   * ponto da janela de 30s do relógio o teste começava.
   *
   * Este teste espera por tempo real de propósito (é o que prova que a credencial vale na
   * janela seguinte, não só na do enrollment), então o limite dele é declarado aqui em vez de
   * herdado do arquivo de configuração — que existe para o resto da suíte, onde 30s é um teto
   * saudável.
   */
  test.setTimeout(120_000);

  const email = `admin@mfa-e2e-${stamp}.test`;
  await bootstrapOrgAdmin(request, email);

  // 1+ chamada direta à Admin REST API do Keycloak (item 5): localizar o usuário real recém
  // criado e marcar a required action — nenhum caminho do produto faz isso hoje sozinho.
  const adminToken = await getKeycloakAdminToken(request);
  const usersRes = await request.get(`${kcBase}/admin/realms/${realm}/users`, {
    params: { email, exact: "true" },
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  expect(usersRes.ok()).toBe(true);
  const users = (await usersRes.json()) as Array<{ id: string }>;
  expect(users, "usuário real recém-criado pelo bootstrap deveria existir no Keycloak").toHaveLength(1);
  const userId = users[0]!.id;

  const requireTotpRes = await request.put(`${kcBase}/admin/realms/${realm}/users/${userId}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: { requiredActions: ["CONFIGURE_TOTP"] },
  });
  expect(requireTotpRes.status(), "PUT real na Admin API deveria marcar a required action").toBe(204);

  // Enrollment real via browser.
  await loginPassword(page, email);
  await page.waitForSelector("#totpSecret", { state: "attached" });
  const rawSecret = await page.locator("#totpSecret").getAttribute("value");
  expect(rawSecret, "Keycloak deveria ter gerado um segredo TOTP real no DOM").toBeTruthy();

  const enrollmentCode = computeTotp(rawSecret!);
  await page.locator("#totp").fill(enrollmentCode);
  await page.locator("#userLabel").fill("e2e-mfa-device");
  await page.locator("#saveTOTPBtn").click();

  await page.waitForURL(/\/app/);
  // App Shell real montado (nunca uma tela de erro/loading eterno) — mesmo elemento usado
  // para o logout logo abaixo, prova dupla propósito: sessão real, chrome real carregado.
  await expect(page.getByRole("button", { name: "Menu do usuário" })).toBeVisible({ timeout: 10_000 });

  // Logout real (mesmo padrão de phase1-profiles-and-user-lifecycle.spec.ts) — prova que a
  // sessão termina de verdade antes do segundo login.
  await page.getByRole("button", { name: "Menu do usuário" }).click();
  await page.getByRole("menuitem", { name: "Sair" }).click();
  await page.waitForURL(/\/login$/);

  // Segundo login do zero: senha de novo, e agora o Keycloak PRECISA pedir o código TOTP —
  // é o critério de aceite real (MFA aplicado em todo login, não só no primeiro).
  await loginPassword(page, email);
  await expect(page.locator("#otp")).toBeVisible({ timeout: 10_000 });

  // Replay protection real do Keycloak: o mesmo código de 30s do enrollment não é aceito de
  // novo dentro da mesma janela — espera a janela seguinte antes de calcular (sincronização
  // real com o relógio do algoritmo TOTP, não um `waitForTimeout` de UI disfarçado).
  //
  // Doc 19 Fase 2: a espera passou a acontecer só quando de fato é necessária. O logout e o
  // segundo login inteiro costumam levar mais que uma janela, e nesse caso o código já é
  // outro — esperar de novo era pagar até 31s para reproduzir uma condição que o próprio
  // fluxo já produziu. Quando o código coincide, a espera continua acontecendo por inteiro:
  // é ela que garante que o Keycloak não está apenas repetindo o código do enrollment.
  const stepMs = 30_000;
  let loginCode = computeTotp(rawSecret!);
  if (loginCode === enrollmentCode) {
    const msIntoStep = Date.now() % stepMs;
    await new Promise((resolve) => setTimeout(resolve, stepMs - msIntoStep + 1_000));
    loginCode = computeTotp(rawSecret!);
    expect(loginCode, "a janela seguinte tem de produzir um código diferente do enrollment").not.toBe(enrollmentCode);
  }
  await page.locator("#otp").fill(loginCode);
  await page.locator("#kc-login").click();

  await page.waitForURL(/\/app/, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Menu do usuário" })).toBeVisible({ timeout: 10_000 });
});
