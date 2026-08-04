import "dotenv/config";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, closeSync, readFileSync } from "node:fs";

// Backup/restore real via pg_dump/pg_restore dentro do próprio container Postgres do
// Temporal (banco `temporal` com o estado de execuções + `temporal_visibility`), não
// um snapshot de volume Docker — prova que o caminho de disaster recovery padrão de
// Postgres funciona sem depender de nada específico do Temporal.
const DUMP_DIR = new URL("../backup", import.meta.url).pathname;
const DUMP_FILE = `${DUMP_DIR}/temporal.dump`;

function run(args: string[], opts: { stdoutFd?: number; input?: Buffer } = {}) {
  console.log(`$ ${args.join(" ")}`);
  execFileSync(args[0]!, args.slice(1), {
    stdio: [opts.input ? "pipe" : "ignore", opts.stdoutFd ?? "inherit", "inherit"],
    input: opts.input,
    maxBuffer: 1024 * 1024 * 512,
  });
}

function main() {
  const mode = process.argv[2];
  if (mode === "backup") {
    if (!existsSync(DUMP_DIR)) mkdirSync(DUMP_DIR, { recursive: true });
    const fd = openSync(DUMP_FILE, "w");
    try {
      run(["docker", "exec", "cmcrm-spike04-postgres", "pg_dump", "-U", "temporal", "-Fc", "-d", "temporal"], {
        stdoutFd: fd,
      });
    } finally {
      closeSync(fd);
    }
    console.log(`[backup] dump salvo em ${DUMP_FILE}`);
  } else if (mode === "restore") {
    run(["docker", "exec", "cmcrm-spike04-postgres", "dropdb", "-U", "temporal", "--if-exists", "temporal_restore_test"]);
    run(["docker", "exec", "cmcrm-spike04-postgres", "createdb", "-U", "temporal", "temporal_restore_test"]);
    const dump = readFileSync(DUMP_FILE);
    run(["docker", "exec", "-i", "cmcrm-spike04-postgres", "pg_restore", "-U", "temporal", "-d", "temporal_restore_test"], {
      input: dump,
    });
    console.log("[restore] restaurado em banco temporal_restore_test (paralelo ao banco original, não sobrescreve)");
  } else {
    console.error("uso: backup-restore.ts backup|restore");
    process.exit(1);
  }
}

main();
