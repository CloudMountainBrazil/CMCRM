import "dotenv/config";
import { Connection, ScheduleClient } from "@temporalio/client";

const SCHEDULE_ID = process.env.TEMPORAL_SLA_SCHEDULE_ID ?? "cmcrm-sla-sweep";

/**
 * Dispara o Schedule real imediatamente (`ScheduleHandle.trigger()`), sem esperar o
 * intervalo configurado — usado pelo e2e (`sla-reassignment.spec.ts`) para não precisar
 * esperar `SLA_SWEEP_INTERVAL_SECONDS` de tempo de relógio real em CI. Isto NÃO é um atalho
 * que substitui o Temporal por polling do teste: o disparo ainda roda inteiramente no
 * servidor Temporal + worker (o mesmo caminho de produção), só antecipado sob demanda —
 * equivalente a um operador clicar "Trigger Now" na Web UI do Temporal.
 */
async function main() {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new ScheduleClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });
  const handle = client.getHandle(SCHEDULE_ID);
  await handle.trigger();
  console.log(`[trigger-sweep-now] disparado '${SCHEDULE_ID}'`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
