import "dotenv/config";
import { loadGoogleWorkspaceConfig } from "../src/config.js";
import { createOAuth2Client, exchangeCodeForTokens } from "../src/oauth/client.js";

/**
 * Doc 09 §3 "OAuth (...refresh)" — a troca de `code` por token real. Precisa de um Client ID/
 * Secret reais e de um `code` genuíno emitido pela tela de consentimento do Google (não é
 * gerável sinteticamente — mesma natureza de bloqueio do Embedded Signup no Spike 7,
 * `prove-embedded-signup-exchange.ts`).
 */
async function main() {
  const code = process.argv[2];
  if (!code) {
    console.error("uso: prove-oauth-token-exchange.ts <code>  (capturado no redirect do fluxo de consentimento OAuth)");
    process.exit(1);
  }
  const config = loadGoogleWorkspaceConfig({ require: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI"] });
  const client = createOAuth2Client(config);
  const tokens = await exchangeCodeForTokens(client, code);
  console.log("[prove-oauth-token-exchange] tokens obtidos:", {
    scope: tokens.scope,
    hasRefreshToken: Boolean(tokens.refresh_token),
    expiry_date: tokens.expiry_date,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
