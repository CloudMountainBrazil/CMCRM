import "dotenv/config";
import { Connection, WorkflowClient } from "@temporalio/client";

/**
 * Fase 7 (doc 10 §3) — inicia o workflow real de renovação de watch do Google para uma
 * conexão já existente no Postgres. Usado pelo e2e (`integrations.spec.ts`) para provar o
 * critério de validação "renovação sobrevive a um restart do worker" SEM depender de nenhuma
 * credencial real do Google — o buffer de renovação padrão (24h) é somado a `delaySeconds`
 * para que o primeiro `sleep()` do workflow dispare poucos segundos depois de iniciado (tempo
 * viável em CI), mesmo espírito de `trigger-sweep-now.ts` (Fase 3) de antecipar sob demanda
 * um timer real, sem substituir o Temporal por polling do teste.
 */
const DEFAULT_RENEWAL_BUFFER_MS = 24 * 60 * 60 * 1000;

async function main() {
  const [organizationId, connectionId, delaySecondsArg] = process.argv.slice(2);
  if (!organizationId || !connectionId) {
    throw new Error("uso: start-google-watch-renewal.ts <organizationId> <connectionId> [delaySeconds=15]");
  }
  const delaySeconds = Number(delaySecondsArg ?? 15);
  const gmailExpiresAtMs = Date.now() + DEFAULT_RENEWAL_BUFFER_MS + delaySeconds * 1000;
  const calendarExpiresAtMs = Date.now() + DEFAULT_RENEWAL_BUFFER_MS + 999_999_000;

  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new WorkflowClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });
  const workflowId = `google-watch-renewal-${connectionId}`;
  await client.start("googleWatchRenewalWorkflow", {
    taskQueue: process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm",
    workflowId,
    args: [{ organizationId, connectionId, gmailExpiresAtMs, calendarExpiresAtMs }],
  });
  console.log(`[start-google-watch-renewal] workflow '${workflowId}' iniciado — próxima renovação do Gmail em ~${delaySeconds}s`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
