import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { browserLoginWithOptionalTotpEnrollment } from "../src/browser-flow.js";
import { generateTotp } from "../src/totp.js";
import { authorizationCodeGrant } from "../src/oidc-client.js";

/**
 * Provisiona uma credencial TOTP real para o usuário de teste via o fluxo de browser do
 * Keycloak (a Admin REST API não tem endpoint para isso — ver src/browser-flow.ts) e
 * grava o secret no .env local. Idempotente na prática: se o usuário já tem TOTP
 * configurado, o Keycloak não pede CONFIGURE_TOTP de novo e este script apenas confirma
 * login com o secret já salvo, sem reescrever nada.
 */
async function main() {
  const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  const realm = requireEnv("KEYCLOAK_REALM");
  const username = "admin@acme.test";
  const password = requireEnv("KEYCLOAK_TEST_USER_PASSWORD");
  const existingSecret = process.env.KEYCLOAK_TEST_TOTP_SECRET;

  const result = await browserLoginWithOptionalTotpEnrollment({
    baseUrl,
    realm,
    clientId: "cmcrm-app",
    redirectUri: "http://localhost:5173/callback",
    username,
    password,
    state: `enroll-${Date.now()}`,
    computeTotp: (secret) => generateTotp(secret),
    knownTotpSecret: existingSecret,
  });

  console.log(result.enrolledTotpSecret ? "TOTP enrollado agora (novo secret)" : "usuário já tinha TOTP configurado, login confirmou");

  if (result.enrolledTotpSecret && result.enrolledTotpSecret !== existingSecret) {
    persistEnvVar("KEYCLOAK_TEST_TOTP_SECRET", result.enrolledTotpSecret);
    console.log("secret TOTP gravado em .env (não impresso)");
  }

  const clientSecret = requireEnv("KEYCLOAK_APP_CLIENT_SECRET");
  const tokens = await authorizationCodeGrant(
    { baseUrl, realm, clientId: "cmcrm-app", clientSecret },
    result.authorizationCode,
    "http://localhost:5173/callback",
  );
  if (tokens.status !== 200) throw new Error(`troca de code por token falhou: ${tokens.status} ${JSON.stringify(tokens.body)}`);
  console.log("troca de authorization code por token: ok (acesso confirmado pós-MFA)");
}

function persistEnvVar(name: string, value: string): void {
  const path = ".env";
  const content = readFileSync(path, "utf8");
  const lines = content.split("\n").filter((line) => !line.startsWith(`${name}=`));
  lines.push(`${name}=${value}`);
  writeFileSync(path, lines.join("\n"));
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`variável de ambiente ${name} ausente`);
  return value;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
