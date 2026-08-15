import type { Page } from "@playwright/test";
import crypto from "node:crypto";

/**
 * Fase 14 (doc 14 §8, item 54) — extraído da duplicação inline em 50 pontos de 37 specs
 * (achado desta fase, nenhum fixture/helper de login existia antes). Centraliza o único lugar
 * que precisa saber lidar com o segundo fator, em DUAS situações reais e distintas:
 *
 * 1. **Conta já tem MFA configurada** (hoje só o e-mail mestre de dev, via MFA retroativa) —
 *    o Keycloak mostra a tela de DIGITAR código. Resolve com o segredo conhecido, guardado em
 *    `DEV_USER_OTP_SECRET`.
 * 2. **Conta nova, criada durante o próprio teste** (`bootstrapOrg` e afins) — a Fase 13 ligou
 *    `CONFIGURE_TOTP` como ação padrão para TODO usuário novo do realm `cmcrm`, então o
 *    primeiro login de qualquer org_admin recém-criado cai na tela de CONFIGURAR o
 *    autenticador, não de digitar código. Achado real desta fase: os specs que fazem
 *    `bootstrapOrg` (analytics-audit, ai-agents, ai-analysis, account-intelligence — pelo menos
 *    4 confirmados travando em "Test timeout... Você precisa configurar o Autenticador Móvel")
 *    quebravam porque só o caso 1 estava tratado. Resolvido descobrindo o segredo AO VIVO (a
 *    própria tela mostra a chave manual) — não precisa de segredo pré-conhecido, porque a conta
 *    é descartada no fim do teste de qualquer forma.
 *
 * Contas sem MFA (a maioria) continuam logando exatamente como antes — nenhuma das duas telas
 * aparece.
 */

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of input.replace(/=+$/, "").toUpperCase()) {
    const val = alphabet.indexOf(c);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function computeTotp(secretB32: string, period = 30, digits = 6): string {
  const key = base32Decode(secretB32);
  const counter = Math.floor(Date.now() / 1000 / period);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = h[h.length - 1]! & 0x0f;
  return ((h.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).toString().padStart(digits, "0");
}

/**
 * Segredos descobertos AO VIVO em `completeNewTotpSetup` (caso 2), guardados em memória do
 * processo do worker Playwright. Achado real: um mesmo spec pode logar como a MESMA conta
 * nova mais de uma vez (ex. configura algo, desloga, loga de novo para conferir efeito) — da
 * segunda vez em diante o Keycloak já não mostra mais a tela de configurar, mostra a de
 * digitar código, e sem este cache não haveria segredo nenhum para calcular esse código.
 */
const discoveredSecrets = new Map<string, string>();

/**
 * E-mail -> segredo TOTP (base32). Primeiro tenta o cache de segredos descobertos nesta
 * mesma execução (contas novas criadas pelo próprio teste); se não achar, cai para a
 * variável de ambiente — hoje só configurada para o e-mail mestre de dev (MFA retroativa,
 * Fase 14). Nunca hardcoded, mesma disciplina de DEV_USER_PASSWORD.
 */
function otpSecretFor(email: string): string | undefined {
  const discovered = discoveredSecrets.get(email);
  if (discovered) return discovered;
  if (email === process.env.DEV_USER_EMAIL) return process.env.DEV_USER_OTP_SECRET;
  return undefined;
}

/**
 * Login real via a tela hospedada do Keycloak (identity-first: usuário e senha em telas
 * separadas). Entra com senha e, SE o Keycloak pedir o segundo fator, completa com o código
 * TOTP calculado a partir do segredo real — sem isso, toda conta com MFA ficaria presa na tela
 * de código sem ninguém para digitar. Contas sem MFA seguem o mesmo caminho de sempre; o
 * `waitFor` do campo `#otp` só adiciona espera de verdade quando o campo realmente aparece.
 */
export async function loginViaKeycloak(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await loginFromLoginPage(page, email, password);
}

/**
 * Mesmo fluxo, mas para quando a página JÁ está em `/login` — depois de um logout
 * (`Sair` → redirect automático) ou do assistente de instalação (`Concluir instalação` já
 * redireciona para `/login` sozinho). Chamar `page.goto("/login")` de novo aqui recarregaria
 * a página sem necessidade.
 */
export async function loginFromLoginPage(page: Page, email: string, password: string): Promise<void> {
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(email);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();

  await page.waitForLoadState("domcontentloaded");

  // Caso 2: conta nova, primeira vez que loga, Keycloak exige configurar o autenticador
  // (required action CONFIGURE_TOTP, defaultAction desde a Fase 13).
  if (page.url().includes("CONFIGURE_TOTP")) {
    await completeNewTotpSetup(page, email);
    return;
  }

  // Caso 1: conta já tem MFA configurada, Keycloak pede o código.
  const otp = page.locator("#otp");
  const otpShown = await otp
    .waitFor({ state: "visible", timeout: 2000 })
    .then(() => true)
    .catch(() => false);
  if (otpShown) {
    const secret = otpSecretFor(email);
    if (!secret) {
      throw new Error(
        `Keycloak pediu o segundo fator para ${email} mas não há segredo TOTP configurado ` +
          "(DEV_USER_OTP_SECRET ausente do .env do e2e) — ver docs/CMCRM_17_HARDENING_KEYCLOAK_MFA_RETROATIVA_v1.0.md",
      );
    }
    await otp.fill(computeTotp(secret));
    await page.locator("#kc-login").click();
  }
}

/**
 * Completa o required action CONFIGURE_TOTP ao vivo: abre o modo manual (a chave não vem em
 * texto no modo QR, só a imagem do código de barras), lê a chave real que o próprio Keycloak
 * gerou para esta conta, calcula o código e confirma. Não depende de nenhum segredo
 * pré-conhecido — funciona para qualquer conta nova, exatamente porque a chave é descoberta na
 * hora.
 */
async function completeNewTotpSetup(page: Page, email: string): Promise<void> {
  const manualLink = page.locator("#mode-manual");
  if (await manualLink.isVisible().catch(() => false)) {
    await manualLink.click();
  }
  await page.locator("#kc-totp-secret-key").waitFor({ state: "visible", timeout: 5000 });
  const secretRaw = await page.locator("#kc-totp-secret-key").innerText();
  const secret = secretRaw.replace(/\s+/g, "");
  discoveredSecrets.set(email, secret);

  await page.locator("#totp").fill(computeTotp(secret));
  const userLabel = page.locator("#userLabel");
  if ((await userLabel.count()) > 0) await userLabel.fill("e2e-auto");
  await page.locator("input[type=submit], button[type=submit]").first().click();
}
