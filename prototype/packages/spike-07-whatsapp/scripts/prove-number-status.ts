import "dotenv/config";
import { loadWhatsappConfig } from "../src/config.js";
import { getPhoneNumberStatus, listMessageTemplates } from "../src/graph/client.js";

// Doc 09 §3 "número comercial" — status de verificação/qualidade do número + templates
// aprovados na WABA (chamada real, sem mock).
async function main() {
  const config = loadWhatsappConfig();
  const status = await getPhoneNumberStatus(config);
  console.log("[prove-number-status] status do número:", status);
  const templates = await listMessageTemplates(config);
  console.log("[prove-number-status] templates da WABA:", templates.data);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
