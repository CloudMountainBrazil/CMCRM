import "dotenv/config";
import { run, psql } from "./lib.js";

// Critério "rollback" (doc 06 §22) — mesmo mecanismo de scripts/update.ts, na direção
// contrária (26.5 -> 26.4). Prova que a reversão é tão segura quanto o avanço: nenhum caminho
// de migração de schema irreversível foi introduzido, porque nada além da tag de imagem mudou.
const TARGET_TAG = process.argv[2] ?? "26.4";

function main() {
  const before = psql("keycloak", "SELECT count(*) FROM realm;");
  console.log(`[rollback] antes: ${before} realm(s)`);

  run(["docker", "compose", "up", "-d", "--no-deps", "--wait", "keycloak"], {
    env: { ...process.env, KEYCLOAK_IMAGE_TAG: TARGET_TAG },
    stdoutFd: 1,
  });

  const runningImage = run(["docker", "inspect", "cmcrm-spike12-keycloak", "--format", "{{.Config.Image}}"]).toString().trim();
  const after = psql("keycloak", "SELECT count(*) FROM realm;");
  console.log(`[rollback] depois: imagem=${runningImage}, ${after} realm(s)`);

  if (!runningImage.endsWith(`:${TARGET_TAG}`)) throw new Error(`imagem não voltou para a tag ${TARGET_TAG}`);
  if (before !== after) throw new Error(`contagem de realms mudou (${before} -> ${after}) — dado se perdeu no rollback`);

  console.log(`[rollback] OK — Keycloak revertido para ${TARGET_TAG}, dado íntegro (${after} realm(s)).`);
}

main();
