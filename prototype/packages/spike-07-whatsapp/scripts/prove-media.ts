import "dotenv/config";
import { loadWhatsappConfig } from "../src/config.js";
import { sendMediaMessage } from "../src/graph/client.js";

async function main() {
  const to = process.argv[2];
  const link = process.argv[3];
  const mediaType = (process.argv[4] ?? "image") as "image" | "document" | "audio" | "video";
  if (!to || !link) {
    console.error("uso: prove-media.ts <numero-E.164> <url-publica-do-arquivo> [image|document|audio|video]");
    process.exit(1);
  }
  const config = loadWhatsappConfig();
  const result = await sendMediaMessage(config, { to, link, mediaType });
  console.log("[prove-media] anexo enviado de verdade contra a Cloud API:", result);
  console.log(
    "Recebimento de mídia inbound (a outra metade do critério doc09 §3 'mídia') é provado pelo webhook real — ver `pnpm webhook:serve` e o payload logado quando um contato enviar um anexo.",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
