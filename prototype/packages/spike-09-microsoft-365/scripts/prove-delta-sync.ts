import "dotenv/config";
import { fetchDeltaPage, mailDeltaPath } from "../src/graph/delta.js";

// PENDENTE de execução real (doc 06 §22 "delta"): precisa de access token real de uma mailbox
// real. Roda a primeira página de delta (sem deltaLink prévio) e imprime o deltaLink devolvido,
// que deve ser persistido para a próxima sincronização incremental.
async function main() {
  const accessToken = process.env.MS_GRAPH_ACCESS_TOKEN;
  if (!accessToken) {
    console.error("defina MS_GRAPH_ACCESS_TOKEN antes de rodar este script.");
    process.exit(1);
  }
  const page = await fetchDeltaPage(accessToken, mailDeltaPath("inbox"));
  console.log(`[prove-delta-sync] itens na primeira página: ${page.items.length}`);
  console.log("[prove-delta-sync] nextLink presente (mais páginas):", Boolean(page.nextLink));
  console.log("[prove-delta-sync] deltaLink presente (fim da rodada, persistir para o próximo sync):", Boolean(page.deltaLink));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
