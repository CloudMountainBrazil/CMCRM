import "dotenv/config";
import { makeClient, TASK_QUEUE } from "../src/workflows/client-helper.js";

// Mesmo padrão dos Spikes 4/5 (start-backend-first.ts / start-durable-agent-run.ts): inicia o
// workflow e SAI IMEDIATAMENTE, simulando o encerramento do processo cliente logo após o start.
// A prova real (doc 09 §3 "retry") é que a política de retry do Temporal reentrega
// automaticamente em caso de falha transitória da Cloud API, sem este processo vivo.
async function main() {
  const client = await makeClient();
  const to = process.argv[2];
  const templateName = process.argv[3] ?? "hello_world";
  const languageCode = process.argv[4] ?? "en_US";
  if (!to) {
    console.error("uso: start-retry-workflow.ts <numero-E.164> [templateName=hello_world] [languageCode=en_US]");
    process.exit(1);
  }
  const workflowId = `whatsapp-retry-run-${Date.now()}`;

  const handle = await client.workflow.start("sendWhatsappTemplateWorkflow", {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [{ to, templateName, languageCode }],
  });

  console.log(JSON.stringify({ workflowId: handle.workflowId, runId: handle.firstExecutionRunId }));
  console.log(`[start-retry-workflow] workflow iniciado, processo cliente encerra agora (PID ${process.pid}).`);
  process.exit(0);
}

main();
