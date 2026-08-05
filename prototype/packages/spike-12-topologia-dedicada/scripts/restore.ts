import "dotenv/config";
import { readFileSync } from "node:fs";
import { run } from "./lib.js";

// Critério "restore" (doc 06 §22) — restaura cada dump em `<db>_restore_test`, em paralelo
// ao banco original (não sobrescreve nada), mesma cautela do Spike 4. Prova que o backup
// gerado por scripts/backup.ts é utilizável de verdade, não só "o comando não deu erro".
const DUMP_DIR = new URL("../backup", import.meta.url).pathname;
const DATABASES = ["cmcrm", "keycloak", "temporal", "temporal_visibility"];

function main() {
  const user = process.env.POSTGRES_ADMIN_USER;
  if (!user) throw new Error("POSTGRES_ADMIN_USER não definido — copie .env.example para .env");

  for (const db of DATABASES) {
    const target = `${db}_restore_test`;
    const dumpFile = `${DUMP_DIR}/${db}.dump`;
    run(["docker", "exec", "cmcrm-spike12-postgres", "dropdb", "-U", user, "--if-exists", target]);
    run(["docker", "exec", "cmcrm-spike12-postgres", "createdb", "-U", user, target]);
    const dump = readFileSync(dumpFile);
    run(["docker", "exec", "-i", "cmcrm-spike12-postgres", "pg_restore", "-U", user, "-d", target], { input: dump });
    const countRel = run([
      "docker", "exec", "cmcrm-spike12-postgres", "psql", "-U", user, "-d", target, "-t", "-c",
      "SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema');",
    ]).toString().trim();
    console.log(`[restore] ${db} -> ${target} (${countRel} tabelas restauradas)`);
  }
  console.log(`[restore] concluído — ${DATABASES.length} bancos restaurados em paralelo, originais intactos.`);
}

main();
