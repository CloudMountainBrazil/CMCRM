import "dotenv/config";
import { createDb, createPool } from "db";
import { PrivacyService } from "../src/modules/privacy/privacy.service.js";
import { PrivacyTemporalClientService } from "../src/modules/privacy/privacy-temporal-client.service.js";
import { reapplyErasures, temporalPorts } from "../src/modules/privacy/erasure-reapply.js";

/**
 * AUD12 — comando pós-restore: reaplica as eliminações registradas no livro-razão fora do banco com
 * data POSTERIOR ao dump restaurado. Ver `docs/tecnico/auditoria.md` ("Depois de um restore").
 *
 * Uso (no contêiner da API, com o worker de pé):
 *   ./node_modules/.bin/tsx scripts/reapply-erasures.ts --desde <data-ISO-do-dump> [--simular]
 *
 * `--desde` é o instante em que o dump foi tirado (o nome do arquivo de `backup.sh` traz a data;
 * `pg_restore -l` mostra "Archive created at"). Use um instante ANTERIOR ao dump se estiver em dúvida:
 * o comando é idempotente, pular quem já está eliminado não custa nada.
 * Roda com `APP_DATABASE_URL` (RLS ativa). Imprime só ids e contagens.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const i = args.indexOf("--desde");
  const desde = i >= 0 ? new Date(args[i + 1] ?? "") : null;
  if (!desde || Number.isNaN(desde.getTime())) {
    throw new Error("uso: reapply-erasures.ts --desde <data-ISO-do-dump> [--simular]");
  }
  const url = process.env.APP_DATABASE_URL;
  if (!url) throw new Error("APP_DATABASE_URL ausente");
  const pool = createPool(url, 3);
  const db = createDb(pool);
  const temporal = new PrivacyTemporalClientService();
  try {
    const privacy = new PrivacyService(db, temporal);
    const out = await reapplyErasures({ db, privacy, ports: temporalPorts(temporal) }, desde, {
      dryRun: args.includes("--simular"),
    });
    for (const it of out.items) console.log(`${it.desfecho}\t${it.tipo}\t${it.org}\t${it.id}`);
    console.log(`desde=${out.since} reaplicadas=${out.reapplied} total=${out.items.length}`);
  } finally {
    await temporal.onModuleDestroy();
    await db.destroy();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
