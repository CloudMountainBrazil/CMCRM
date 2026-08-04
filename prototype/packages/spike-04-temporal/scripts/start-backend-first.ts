import "dotenv/config";
import { makeClient, TASK_QUEUE } from "../src/client-helper.js";

// Este script inicia o workflow e SAI IMEDIATAMENTE (process.exit), simulando de
// propósito o encerramento do processo cliente/aba do navegador logo após o start —
// a prova real é que o workflow continua rodando no servidor sem este processo vivo.
async function main() {
  const client = await makeClient();
  const timerSeconds = Number(process.argv[2] ?? "90");
  const label = process.argv[3] ?? "prova-backend-first";
  const workflowId = `backend-first-proof-${Date.now()}`;

  const handle = await client.workflow.start("backendFirstProofWorkflow", {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [label, timerSeconds],
  });

  console.log(JSON.stringify({ workflowId: handle.workflowId, runId: handle.firstExecutionRunId, timerSeconds }));
  console.log(`[start-backend-first] workflow iniciado, processo cliente encerra agora (PID ${process.pid}).`);
  process.exit(0);
}

main();
