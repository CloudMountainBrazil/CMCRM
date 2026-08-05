import "dotenv/config";
import { loadMicrosoft365Config } from "../src/config.js";
import { createConfidentialClient, exchangeCodeForTokens } from "../src/oauth/client.js";

// PENDENTE de execução real (doc 06 §22 "OAuth" — troca de código/refresh): precisa de um App
// Registration real no Entra ID e de um `code` genuíno emitido pela tela de consentimento — não
// é sintetizável, mesma natureza de bloqueio do Spike 8 (ADR 0008 §4.1) e do Spike 7 (Embedded
// Signup, ADR 0007 §5).
async function main() {
  const code = process.argv[2];
  if (!code) {
    console.error("uso: prove-oauth-token-exchange.ts <code>");
    console.error("O <code> vem do redirect após completar o consentimento manualmente na URL de prove:oauth-url.");
    process.exit(1);
  }
  const config = loadMicrosoft365Config();
  const client = createConfidentialClient(config);
  const result = await exchangeCodeForTokens(client, code, config.oauthRedirectUri);
  console.log("[prove-oauth-token-exchange] token obtido, expiresOn:", result?.expiresOn);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
