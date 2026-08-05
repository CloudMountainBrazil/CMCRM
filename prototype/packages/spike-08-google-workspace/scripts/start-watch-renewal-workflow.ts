import "dotenv/config";
import { makeClient, TASK_QUEUE } from "../src/workflows/client-helper.js";

// Mesmo padrão dos Spikes 4/5/7 (start-backend-first.ts / start-durable-agent-run.ts /
// start-retry-workflow.ts): inicia o workflow e SAI IMEDIATAMENTE, simulando o encerramento do
// processo cliente logo após o start. A prova real (doc 09 §3 "renovação") é que o watch/canal
// se renovam sozinhos no servidor, sem este processo vivo.
async function main() {
  const mailboxId = process.argv[2];
  const calendarId = process.argv[3] ?? "primary";
  if (!mailboxId) {
    console.error("uso: start-watch-renewal-workflow.ts <mailboxId> [calendarId=primary]");
    console.error("Precisa de um watch/canal já registrados (prove-gmail-watch.ts / prove-calendar-watch.ts) para ter as expirações reais de entrada.");
    process.exit(1);
  }
  const gmailWatchExpirationMs = Number(process.env.GOOGLE_GMAIL_WATCH_EXPIRATION_MS);
  const calendarWatchExpirationMs = Number(process.env.GOOGLE_CALENDAR_WATCH_EXPIRATION_MS);
  if (!gmailWatchExpirationMs || !calendarWatchExpirationMs) {
    console.error("defina GOOGLE_GMAIL_WATCH_EXPIRATION_MS e GOOGLE_CALENDAR_WATCH_EXPIRATION_MS (saída de prove-gmail-watch.ts / prove-calendar-watch.ts).");
    process.exit(1);
  }

  const client = await makeClient();
  const workflowId = `google-workspace-watch-renewal-${mailboxId}`;

  const handle = await client.workflow.start("watchRenewalWorkflow", {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [{ mailboxId, calendarId, gmailWatchExpirationMs, calendarWatchExpirationMs }],
  });

  console.log(JSON.stringify({ workflowId: handle.workflowId, runId: handle.firstExecutionRunId }));
  console.log(`[start-watch-renewal-workflow] workflow iniciado, processo cliente encerra agora (PID ${process.pid}).`);
  process.exit(0);
}

main();
