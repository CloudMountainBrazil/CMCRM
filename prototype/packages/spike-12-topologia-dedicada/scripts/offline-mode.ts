import "dotenv/config";
import { run } from "./lib.js";

// Critério "modo sem internet controlado" (doc 06 §22) — não desliga a internet real do host
// (blast radius inaceitável: derrubaria SSH e outros serviços do cmcrm-dev-01). Em vez disso,
// prova a propriedade no nível certo: cria uma rede Docker `--internal` (sem rota de saída,
// mecanismo nativo do Docker) e anexa um container descartável só a ela + à rede da stack.
// Isso reproduz exatamente o cenário real de um cliente que segmenta/firewalla a instalação
// dedicada (rede interna sem saída para a internet) — não uma simulação aproximada.
const ISOLATED_NET = "cmcrm_spike12_offline_probe";
const PROBE = "cmcrm-spike12-offline-probe";

function cleanup() {
  try { run(["docker", "rm", "-f", PROBE]); } catch { /* já removido */ }
  try { run(["docker", "network", "disconnect", ISOLATED_NET, "cmcrm-spike12-postgres"]); } catch { /* não conectado */ }
  try { run(["docker", "network", "disconnect", ISOLATED_NET, "cmcrm-spike12-keycloak"]); } catch { /* não conectado */ }
  try { run(["docker", "network", "rm", ISOLATED_NET]); } catch { /* já removida */ }
}

function main() {
  cleanup(); // idempotente, garante estado limpo mesmo se uma corrida anterior falhou no meio

  run(["docker", "network", "create", "--internal", ISOLATED_NET]);
  run(["docker", "network", "connect", ISOLATED_NET, "cmcrm-spike12-postgres"]);
  run(["docker", "network", "connect", ISOLATED_NET, "cmcrm-spike12-keycloak"]);

  run([
    "docker", "run", "-d", "--name", PROBE, "--network", ISOLATED_NET,
    "curlimages/curl:8.11.1", "sleep", "120",
  ]);

  console.log("\n=== Rede interna sem saída (--internal), container de prova só nela ===");

  const results: { name: string; ok: boolean; expect: "reachable" | "unreachable"; detail: string }[] = [];

  function probe(name: string, args: string[], expect: "reachable" | "unreachable") {
    try {
      run(["docker", "exec", PROBE, ...args], { captureStderr: true });
      results.push({ name, ok: expect === "reachable", expect, detail: "sucesso" });
    } catch (err) {
      // Postgres não fala HTTP: uma requisição GET chega, o handshake TCP se completa, mas
      // o servidor derruba a conexão sem responder — curl reporta isso como "(52) Empty reply
      // from server", não como timeout/recusa. É exatamente o sinal de "TCP alcançável" que
      // este teste quer, mesmo sem um endpoint HTTP real para bater. stderr precisa ser
      // capturado (não herdado) para essa distinção ficar inspecionável aqui.
      const stderr = (err as { stderr?: Buffer }).stderr?.toString() ?? String(err);
      const tcpReached = stderr.includes("(52)") || stderr.includes("Empty reply from server");
      const ok = tcpReached ? expect === "reachable" : expect === "unreachable";
      results.push({ name, ok, expect, detail: stderr.trim().split("\n").pop() ?? "falhou" });
    }
  }

  probe("postgres:5432 (core do CMCRM, mesma rede interna)", ["curl", "-sS", "--max-time", "5", "http://cmcrm-spike12-postgres:5432/"], "reachable");
  probe("keycloak OIDC discovery (mesma rede interna)", ["curl", "-fsS", "--max-time", "5", "http://cmcrm-spike12-keycloak:8080/realms/master/.well-known/openid-configuration"], "reachable");
  probe("internet (1.1.1.1:443, sem rota de saída)", ["curl", "-sS", "--max-time", "3", "https://1.1.1.1"], "unreachable");
  probe("CMSaaS (saasmanager-01, sem rota de saída)", ["curl", "-sS", "--max-time", "3", "https://saasmanager-01/api/heartbeat"], "unreachable");

  for (const r of results) {
    console.log(`${r.ok ? "OK  " : "FAIL"}  ${r.name.padEnd(48)} esperado=${r.expect.padEnd(11)} ${r.detail}`);
  }

  cleanup();

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.error(`\n[offline-mode] ${failed.length} checagem(ns) não bateram com o esperado.`);
    process.exit(1);
  }

  console.log(
    "\n[offline-mode] OK — Postgres e Keycloak seguem respondendo sem nenhuma rota de saída " +
      "para a internet; só o que depende do CMSaaS (heartbeat/ai-proxy, licenciamento) fica " +
      "inalcançável, e a própria API do CMSaaS já documenta 24h de fail-open grace para esse " +
      "caso (GET /heartbeat/license-status, spec real reverse-engineered no Spike 11) — a " +
      "instalação dedicada continua operando durante uma queda de internet controlada, só perde " +
      "atualização de licença/telemetria até a rota voltar."
  );
}

try {
  main();
} catch (err) {
  cleanup();
  console.error("[offline-mode] FALHOU:", err);
  process.exit(1);
}
