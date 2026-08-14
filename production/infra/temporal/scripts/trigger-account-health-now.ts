import "dotenv/config";
import { Connection, Client } from "@temporalio/client";

/**
 * Dispara o snapshot de saúde por conta imediatamente (doc 14 Fase 6) — usado pelo e2e e por quem precisar do efeito sem
 * esperar o Schedule. Mesmo desenho de `trigger-health-snapshot-now.ts`.
 */
async function main() {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new Client({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });
  const organizationId = process.argv[2];
  const handle = await client.workflow.start("accountHealthSnapshotWorkflow", {
    taskQueue: process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm",
    workflowId: `cmcrm-account-health-manual-${Date.now()}`,
    args: [organizationId ? { organizationId } : {}],
  });
  const result = await handle.result();
  console.log(JSON.stringify(result, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
