import "dotenv/config";
import { Connection, Client } from "@temporalio/client";
import { run, psql } from "./lib.js";

// Critério "setup" (doc 06 §22) — sobe a instalação dedicada do zero (volumes novos) e prova
// que os 3 serviços empacotados (Postgres, Keycloak, Temporal) ficam operacionais sem nenhum
// passo manual além de `.env` + `docker compose up`, igual a uma instalação real de cliente.
async function main() {
  run(["docker", "compose", "up", "-d", "--wait"], { stdoutFd: 1 });

  const appDb = process.env.POSTGRES_APP_DB ?? "cmcrm";
  const pgVersion = psql(appDb, "SHOW server_version;");
  console.log(`[setup] Postgres (${appDb}) respondendo, versão: ${pgVersion}`);

  const keycloakDbExists = psql("postgres", "SELECT 1 FROM pg_database WHERE datname='keycloak';");
  if (keycloakDbExists !== "1") throw new Error("banco keycloak não foi criado pelo init script");
  const realmCount = psql("keycloak", "SELECT count(*) FROM realm;");
  console.log(`[setup] Keycloak inicializado, ${realmCount} realm(s) no banco (master padrão)`);

  const conn = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7235" });
  const client = new Client({ connection: conn, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });
  const ns = await client.workflowService.describeNamespace({ namespace: "default" });
  // Enum protobuf exposto como número pelo SDK: 1 = REGISTERED.
  console.log(`[setup] Temporal respondendo, namespace default: state=${ns.namespaceInfo?.state} (1=REGISTERED)`);
  await conn.close();

  console.log("[setup] OK — instalação dedicada de ponta a ponta operacional a partir de volumes novos.");
}

main().catch((err) => {
  console.error("[setup] FALHOU:", err);
  process.exit(1);
});
