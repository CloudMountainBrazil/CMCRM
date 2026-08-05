import "dotenv/config";
import { loadWhatsappConfig } from "../src/config.js";
import { exchangeEmbeddedSignupCode } from "../src/graph/client.js";

/**
 * O fluxo Embedded Signup em si é client-side (popup do Facebook Login for Business, aberto
 * pelo usuário logado no CMCRM) — não existe endpoint de API para "fazer" esse fluxo por trás.
 * Este script prova a metade de backend do critério (doc 09 §3 "Embedded Signup"): trocar o
 * `code` de autorização (capturado pelo callback do popup) por um token de acesso real via
 * Graph API. Precisa do App ID/Secret reais e de um `code` real gerado pelo popup.
 */
async function main() {
  const code = process.argv[2];
  if (!code) {
    console.error("uso: prove-embedded-signup-exchange.ts <code>  (capturado pelo callback do popup de Embedded Signup)");
    process.exit(1);
  }
  const config = loadWhatsappConfig({ require: ["META_APP_ID", "META_APP_SECRET"] });
  const result = await exchangeEmbeddedSignupCode(config, code);
  console.log("[prove-embedded-signup-exchange] token trocado com sucesso:", {
    token_type: result.token_type,
    expires_in: result.expires_in,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
