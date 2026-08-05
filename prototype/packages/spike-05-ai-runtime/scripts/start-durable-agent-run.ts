import "dotenv/config";
import { makeClient, TASK_QUEUE } from "../src/workflows/client-helper.js";

// Mesmo padrão do Spike 4 (start-backend-first.ts): inicia o workflow e SAI IMEDIATAMENTE,
// simulando o encerramento do processo cliente/aba do navegador logo após o start. A prova real
// (doc09 §1, "execução de agente de IA" listada explicitamente) é que a chamada real ao provider
// de IA, dentro da activity, continua e completa no worker sem este processo vivo.
async function main() {
  const client = await makeClient();
  const organizationId = process.argv[2] ?? "org-acme";
  const userMessage = process.argv[3] ?? "Quais oportunidades estão em aberto para o meu tenant? Me dê o valor total em uma frase.";
  const workflowId = `durable-agent-run-${Date.now()}`;

  const handle = await client.workflow.start("durableAgentRunWorkflow", {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [{ organizationId, userId: "user-durable-proof", userMessage }],
  });

  console.log(JSON.stringify({ workflowId: handle.workflowId, runId: handle.firstExecutionRunId }));
  console.log(`[start-durable-agent-run] workflow iniciado, processo cliente encerra agora (PID ${process.pid}).`);
  process.exit(0);
}

main();
