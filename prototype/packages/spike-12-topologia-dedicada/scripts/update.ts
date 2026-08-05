import "dotenv/config";
import { run, psql } from "./lib.js";

// Critério "atualização" (doc 06 §22) — troca real de imagem (Keycloak 26.4 -> 26.5, ambas
// tags publicadas de verdade) sem tocar nos volumes. Funciona porque nenhum dos 3 serviços
// guarda estado no próprio container — tudo vive no Postgres compartilhado (ver
// docker-compose.yml) — então trocar a tag e recriar só o container é seguro. A prova real
// é a contagem de realms antes/depois ser idêntica: dado não se perde numa troca de imagem.
const TARGET_TAG = process.argv[2] ?? "26.5";

function main() {
  const before = psql("keycloak", "SELECT count(*) FROM realm;");
  console.log(`[update] antes: ${before} realm(s), tag atual do Keycloak`);

  run(["docker", "compose", "up", "-d", "--no-deps", "--wait", "keycloak"], {
    env: { ...process.env, KEYCLOAK_IMAGE_TAG: TARGET_TAG },
    stdoutFd: 1,
  });

  const runningImage = run(["docker", "inspect", "cmcrm-spike12-keycloak", "--format", "{{.Config.Image}}"]).toString().trim();
  const after = psql("keycloak", "SELECT count(*) FROM realm;");
  console.log(`[update] depois: imagem=${runningImage}, ${after} realm(s)`);

  if (!runningImage.endsWith(`:${TARGET_TAG}`)) throw new Error(`imagem não trocou para a tag ${TARGET_TAG}`);
  if (before !== after) throw new Error(`contagem de realms mudou (${before} -> ${after}) — dado se perdeu na atualização`);

  console.log(`[update] OK — Keycloak atualizado para ${TARGET_TAG}, dado íntegro (${after} realm(s)).`);
}

main();
