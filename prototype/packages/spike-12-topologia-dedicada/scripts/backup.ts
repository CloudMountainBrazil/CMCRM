import "dotenv/config";
import { existsSync, mkdirSync, openSync, closeSync } from "node:fs";
import { run } from "./lib.js";

// Critério "backup" (doc 06 §22) — os 3 consumidores dividem um único Postgres (ver
// docker-compose.yml), então backup real de uma instalação dedicada é 1 pg_dump por banco
// lógico, não um mecanismo por serviço. Formato -Fc (custom, comprimido) para restore seletivo,
// mesmo padrão já provado no Spike 4 (ADR 0003, scripts/backup-restore.ts).
const DUMP_DIR = new URL("../backup", import.meta.url).pathname;
const DATABASES = ["cmcrm", "keycloak", "temporal", "temporal_visibility"];

function main() {
  const user = process.env.POSTGRES_ADMIN_USER;
  if (!user) throw new Error("POSTGRES_ADMIN_USER não definido — copie .env.example para .env");
  if (!existsSync(DUMP_DIR)) mkdirSync(DUMP_DIR, { recursive: true });

  for (const db of DATABASES) {
    const dumpFile = `${DUMP_DIR}/${db}.dump`;
    const fd = openSync(dumpFile, "w");
    try {
      run(["docker", "exec", "cmcrm-spike12-postgres", "pg_dump", "-U", user, "-Fc", "-d", db], { stdoutFd: fd });
    } finally {
      closeSync(fd);
    }
    console.log(`[backup] ${db} -> ${dumpFile}`);
  }
  console.log(`[backup] concluído — ${DATABASES.length} bancos salvos em ${DUMP_DIR}`);
}

main();
