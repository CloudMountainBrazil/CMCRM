import "dotenv/config";
import { createDb, createPool } from "db";
import { discardAutomationBacklog } from "../src/automations/discard-backlog.js";

/**
 * A-C-03: roda ANTES de `ensure-automation-sweep-schedule` em instalação que já tem o produto
 * em uso. Sem argumento: só conta o acúmulo de `automation_runs` pendentes (ensaio). Com
 * `--apply`: marca o acúmulo como expirado, sem disparar webhook, e-mail nem tarefa.
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const db = createDb(createPool(process.env.APP_DATABASE_URL || "", 2));
  try {
    const r = await discardAutomationBacklog(db, { apply });
    console.log(
      `[discard-automation-backlog] organizações=${r.organizationsScanned} pendentes=${r.pending} ` +
        (apply ? `descartados=${r.discarded}` : "(ensaio: nada alterado; use --apply para descartar)"),
    );
  } finally {
    await db.destroy();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
