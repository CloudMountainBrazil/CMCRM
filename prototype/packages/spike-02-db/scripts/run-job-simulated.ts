import "dotenv/config";
import { createDb, createPool } from "../src/db.js";
import { runReconciliationJob } from "../src/jobs/reconciliation-job.js";

// Executável isolado: `pnpm job:simulate <organizationId>`. Propositalmente não há
// nenhum conceito de request/response/sessão aqui — só um organizationId, como um
// worker real receberia de uma fila.
async function main() {
  const organizationId = process.argv[2];
  if (!organizationId) {
    console.error("uso: tsx scripts/run-job-simulated.ts <organizationId>");
    process.exit(1);
  }
  const pool = createPool(process.env.APP_DATABASE_URL!, 2);
  const db = createDb(pool);
  const count = await runReconciliationJob(db, organizationId);
  console.log(`job de reconciliação processou ${count} empresa(s) da organização ${organizationId} sem contexto HTTP`);
  await pool.end();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
