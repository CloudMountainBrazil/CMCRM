import "dotenv/config";
import { existsSync, unlinkSync } from "node:fs";
import { startCmcrmMcpHttpServer } from "../src/server/httpServer.js";
import { connectExternalMcpClient } from "../src/client/externalAgentClient.js";
import { SEED_API_KEYS } from "../src/server/tenantAuth.js";
import { readAuditLog } from "../src/server/auditLog.js";

const AUDIT_PATH = process.env.MCP_AUDIT_LOG_PATH ?? "./data/mcp-audit-log.jsonl";

// Prova "audit" (doc06 §22) com trilha real, não simulada: cada chamada de tool através da
// fronteira MCP (sucesso, erro de negócio, rejeição de auth) gera uma linha JSONL real, lida de
// volta do disco no final (não apenas "confiar" que o código logaria).
async function main() {
  if (existsSync(AUDIT_PATH)) unlinkSync(AUDIT_PATH);

  const port = Number(process.env.CMCRM_MCP_PORT ?? 4061) + 3;
  const httpServer = await startCmcrmMcpHttpServer(port);

  const acmeKey = Object.keys(SEED_API_KEYS).find((k) => SEED_API_KEYS[k]!.organizationId === "org-acme")!;
  const { client, close } = await connectExternalMcpClient(httpServer.url, acmeKey);

  await client.callTool({ name: "listOpportunities", arguments: {} }); // tool_ok
  await client.callTool({ name: "createFollowUpTask", arguments: { opportunityId: "opp-9", note: "tentativa cross-tenant" } }); // tool_error (opp-9 não é do tenant)

  await close();

  try {
    await connectExternalMcpClient(httpServer.url, "cmcrm_mcp_live_TOKEN_INVALIDO", "auditoria-attacker");
  } catch {
    // esperado - o ponto é a linha de audit gerada pelo middleware, não a exceção em si
  }

  await httpServer.close();

  const entries = readAuditLog(AUDIT_PATH);
  console.log(`${entries.length} entrada(s) real(is) lida(s) de ${AUDIT_PATH}:`);
  for (const e of entries) console.log(`- ${e.ts} org=${e.organizationId ?? "-"} tool=${e.toolName ?? "-"} outcome=${e.outcome}`);

  const ok = entries.find((e) => e.outcome === "tool_ok" && e.toolName === "listOpportunities" && e.organizationId === "org-acme");
  const errored = entries.find((e) => e.outcome === "tool_error" && e.toolName === "createFollowUpTask");
  const rejected = entries.find((e) => e.outcome === "auth_rejected");
  if (!ok || !errored || !rejected) {
    throw new Error(`Trilha de auditoria incompleta - esperado tool_ok, tool_error e auth_rejected. Encontrado: ${JSON.stringify(entries.map((e) => e.outcome))}`);
  }

  const rawText = entries.map((e) => JSON.stringify(e)).join("\n");
  const secretsInLog = Object.keys(SEED_API_KEYS).filter((key) => rawText.includes(key));
  if (secretsInLog.length > 0) {
    throw new Error(`VAZAMENTO: API key(s) em texto puro no audit log: ${secretsInLog.join(",")}`);
  }
  console.log("\nConfirmado: audit trail real com sucesso/erro/rejeição, escopado por org, sem nenhuma API key em texto puro no log.");
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
