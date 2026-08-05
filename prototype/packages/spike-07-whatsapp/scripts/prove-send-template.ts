import "dotenv/config";
import { loadWhatsappConfig } from "../src/config.js";
import { sendTemplateMessage } from "../src/graph/client.js";

async function main() {
  const to = process.argv[2];
  const templateName = process.argv[3] ?? "hello_world";
  const languageCode = process.argv[4] ?? "en_US";
  if (!to) {
    console.error("uso: prove-send-template.ts <numero-E.164> [templateName=hello_world] [languageCode=en_US]");
    process.exit(1);
  }
  const config = loadWhatsappConfig();
  const result = await sendTemplateMessage(config, { to, templateName, languageCode });
  console.log("[prove-send-template] mensagem de template enviada de verdade contra a Cloud API:", result);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
