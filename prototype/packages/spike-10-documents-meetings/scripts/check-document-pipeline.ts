import "dotenv/config";
import { makeClient } from "../src/workflows/client-helper.js";

// Roda em um processo NOVO (nunca conectado ao processo que fez o start) - prova que o estado
// da pipeline vive inteiramente no servidor Temporal, nao na memoria de nenhum cliente.
async function main() {
  const workflowId = process.argv[2];
  if (!workflowId) {
    console.error("uso: check-document-pipeline.ts <workflowId>");
    process.exit(1);
  }
  const client = await makeClient();
  const handle = client.workflow.getHandle(workflowId);

  const describeResult = await handle.describe();
  console.log("[check-document-pipeline] status:", describeResult.status.name);

  const result = await handle.result();
  console.log("[check-document-pipeline] resultado:", JSON.stringify(result, null, 2));

  const history = await handle.fetchHistory();
  console.log(`[check-document-pipeline] total de eventos no historico: ${(history.events ?? []).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
