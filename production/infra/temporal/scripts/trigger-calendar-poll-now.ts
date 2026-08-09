import "dotenv/config";
import { Connection, ScheduleClient } from "@temporalio/client";

const SCHEDULE_ID = process.env.TEMPORAL_CALENDAR_POLL_SCHEDULE_ID ?? "cmcrm-calendar-poll";

/** Dispara o Schedule real imediatamente — mesmo padrão de `trigger-imap-poll-now.ts`, usado pela validação e2e desta fase para não esperar CALENDAR_POLL_INTERVAL_SECONDS de tempo de relógio real. */
async function main() {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new ScheduleClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });
  const handle = client.getHandle(SCHEDULE_ID);
  await handle.trigger();
  console.log(`[trigger-calendar-poll-now] disparado '${SCHEDULE_ID}'`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
