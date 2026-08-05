import "dotenv/config";
import { startCmcrmMcpHttpServer } from "../src/server/httpServer.js";
import { connectExternalMcpClient } from "../src/client/externalAgentClient.js";
import { SEED_API_KEYS } from "../src/server/tenantAuth.js";

// Prova "tool discovery" (doc06 §22): um cliente MCP externo REAL descobre as tools do CMCRM em
// runtime via `tools/list`, sem nenhum conhecimento prévio do código TypeScript do CMCRM - é
// exatamente a diferença que separa MCP (descoberta dinâmica, para fora) de tools nativas
// (registradas estaticamente no boot, para dentro, ADR 0005 §4.4).
async function main() {
  const port = Number(process.env.CMCRM_MCP_PORT ?? 4061);
  const httpServer = await startCmcrmMcpHttpServer(port);
  console.log(`Servidor MCP do CMCRM real, ouvindo em ${httpServer.url}`);

  const acmeKey = Object.keys(SEED_API_KEYS).find((k) => SEED_API_KEYS[k]!.organizationId === "org-acme")!;
  const { client, close } = await connectExternalMcpClient(httpServer.url, acmeKey);
  console.log("Cliente externo conectado. Versão do servidor negociada:", client.getServerVersion());

  const result = await client.listTools();
  console.log(`\n${result.tools.length} tool(s) descoberta(s) via tools/list:`);
  for (const tool of result.tools) {
    console.log(`- ${tool.name} | title="${tool.title}" | description="${tool.description}"`);
  }

  const names = result.tools.map((t) => t.name).sort();
  const expected = ["createFollowUpTask", "getOpportunity", "listOpportunities"].sort();
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    throw new Error(`Conjunto de tools inesperado. Esperado ${expected.join(",")}, recebido ${names.join(",")}`);
  }

  const forbidden = ["sendEmailToCustomer", "deleteAllOpportunities", "requestHandoffToHuman"];
  const leaked = names.filter((n) => forbidden.includes(n));
  if (leaked.length > 0) {
    throw new Error(`VAZAMENTO: tool(s) interna(s) de alto risco expostas via MCP: ${leaked.join(",")}`);
  }
  console.log("\nConfirmado: apenas as 3 tools do allowlist externo aparecem - nenhuma tool de alto risco/interna vazou para a fronteira MCP.");

  const allVersioned = result.tools.every((t) => t.title?.includes("mcp-tool-v"));
  if (!allVersioned) throw new Error("Alguma tool não carrega versão de contrato no title.");
  console.log("Confirmado: toda tool descoberta carrega versão de contrato própria (independente da versão do servidor).");

  await close();
  await httpServer.close();
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
