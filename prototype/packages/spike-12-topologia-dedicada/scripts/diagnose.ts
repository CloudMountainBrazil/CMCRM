import "dotenv/config";
import { Connection, Client } from "@temporalio/client";
import { run, psql } from "./lib.js";

// Critério "diagnóstico" (doc 06 §22) — o que um operador (ou o próprio CMSaaS, via heartbeat,
// ver ADR 0011 §6) rodaria para saber se uma instalação dedicada está saudável, sem depender
// de acesso interativo aos containers. Sai com código != 0 se qualquer checagem falhar —
// pensado para rodar em cron/systemd timer numa instalação real.
type Check = { name: string; ok: boolean; detail: string };

async function main() {
  const checks: Check[] = [];

  try {
    const ps = run(["docker", "compose", "ps", "--format", "json"]).toString();
    const lines = ps.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
    for (const svc of lines) {
      const healthy = svc.Health ? svc.Health === "healthy" : svc.State === "running";
      checks.push({ name: `container:${svc.Service}`, ok: healthy, detail: `${svc.State}${svc.Health ? `/${svc.Health}` : ""}` });
    }
  } catch (err) {
    checks.push({ name: "docker compose ps", ok: false, detail: String(err) });
  }

  try {
    const version = psql(process.env.POSTGRES_APP_DB ?? "cmcrm", "SELECT 1;");
    checks.push({ name: "postgres:query", ok: version === "1", detail: version });
  } catch (err) {
    checks.push({ name: "postgres:query", ok: false, detail: String(err) });
  }

  try {
    const res = run(["docker", "exec", "cmcrm-spike12-postgres", "du", "-sh", "/var/lib/postgresql"]).toString().trim();
    checks.push({ name: "postgres:disk-usage-volume", ok: true, detail: res });
  } catch (err) {
    checks.push({ name: "postgres:disk-usage-volume", ok: false, detail: String(err) });
  }

  try {
    const kcPort = process.env.KC_HOSTNAME_PORT ?? "8182";
    run(["curl", "-fsS", `http://127.0.0.1:${kcPort}/realms/master/.well-known/openid-configuration`]);
    checks.push({ name: "keycloak:oidc-discovery", ok: true, detail: "200" });
  } catch (err) {
    checks.push({ name: "keycloak:oidc-discovery", ok: false, detail: String(err) });
  }

  try {
    const conn = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7235" });
    const client = new Client({ connection: conn, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });
    const ns = await client.workflowService.describeNamespace({ namespace: "default" });
    await conn.close();
    // O SDK expõe o enum protobuf como número, não como string ("NAMESPACE_STATE_REGISTERED"
    // não existe em runtime nesta versão) — 1 = REGISTERED (temporal/api/enums/v1/namespace.proto).
    checks.push({ name: "temporal:describe-namespace", ok: Number(ns.namespaceInfo?.state) === 1, detail: `state=${ns.namespaceInfo?.state}` });
  } catch (err) {
    checks.push({ name: "temporal:describe-namespace", ok: false, detail: String(err) });
  }

  console.log("\n=== Diagnóstico da instalação dedicada (Spike 12) ===");
  for (const c of checks) {
    console.log(`${c.ok ? "OK  " : "FAIL"}  ${c.name.padEnd(32)} ${c.detail}`);
  }

  const failed = checks.filter((c) => !c.ok);
  if (failed.length > 0) {
    console.error(`\n[diagnose] ${failed.length} checagem(ns) falhando.`);
    process.exit(1);
  }
  console.log("\n[diagnose] todas as checagens OK.");
}

main().catch((err) => {
  console.error("[diagnose] erro inesperado:", err);
  process.exit(1);
});
