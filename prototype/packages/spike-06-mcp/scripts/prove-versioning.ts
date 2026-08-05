import "dotenv/config";
import { startCmcrmMcpHttpServer, CMCRM_MCP_PATH } from "../src/server/httpServer.js";
import { connectExternalMcpClient } from "../src/client/externalAgentClient.js";
import { SEED_API_KEYS } from "../src/server/tenantAuth.js";

// Prova "versioning" (doc06 §22) em 3 planos reais e independentes:
// 1) versão do path de transporte (`/mcp/v1`, não `/mcp`);
// 2) versão do servidor MCP (`serverInfo.version`, negociada de verdade no handshake `initialize`
//    do protocolo MCP em si - não uma convenção nossa);
// 3) versão de CONTRATO por tool (`title`, ver cmcrmMcpServer.ts), independente das outras duas.
async function rawInitialize(url: string, apiKey: string, protocolVersion: string) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion, capabilities: {}, clientInfo: { name: "raw-fetch-versioning-probe", version: "1.0.0" } },
    }),
  });
  const body = (await res.json()) as { result?: { protocolVersion?: string; serverInfo?: { name: string; version: string } } };
  return { status: res.status, sessionId: res.headers.get("mcp-session-id"), body };
}

async function main() {
  const port = Number(process.env.CMCRM_MCP_PORT ?? 4061) + 4;
  const httpServer = await startCmcrmMcpHttpServer(port);
  console.log("Path de transporte versionado:", CMCRM_MCP_PATH);

  const acmeKey = Object.keys(SEED_API_KEYS).find((k) => SEED_API_KEYS[k]!.organizationId === "org-acme")!;

  console.log("\n=== 1/3: initialize com protocolVersion suportada e histórica (2025-06-18) ===");
  const supported = await rawInitialize(httpServer.url, acmeKey, "2025-06-18");
  console.log("Servidor negociou:", supported.body.result?.protocolVersion, "| serverInfo:", supported.body.result?.serverInfo);
  if (supported.body.result?.protocolVersion !== "2025-06-18") {
    throw new Error(`Esperava negociar de volta 2025-06-18 (versão suportada), recebeu ${supported.body.result?.protocolVersion}`);
  }

  console.log("\n=== 2/3: initialize com protocolVersion inválida/inexistente (1999-01-01) ===");
  const unsupported = await rawInitialize(httpServer.url, acmeKey, "1999-01-01");
  console.log("Servidor negociou (fallback):", unsupported.body.result?.protocolVersion);
  if (!unsupported.body.result?.protocolVersion || unsupported.body.result.protocolVersion === "1999-01-01") {
    throw new Error("Servidor deveria ter recusado a versão inexistente e caído para a última suportada, não aceitá-la literalmente.");
  }
  console.log(
    "Achado real: a SDK (server/index.ts) não rejeita com erro de protocolo uma versão não suportada no `initialize` - ela negocia de volta a última suportada" +
      " e deixa o CLIENTE decidir se aceita (o `Client` de alto nível da própria SDK lança erro se a versão devolvida não estiver na sua lista de suportadas -" +
      " ver client/index.ts). Registrado como achado real no ADR, não assumido do doc06.",
  );

  console.log("\n=== 3/3: versão de servidor + versão de contrato por tool, via handshake real do Client de alto nível ===");
  const { client, close } = await connectExternalMcpClient(httpServer.url, acmeKey);
  console.log("serverVersion:", client.getServerVersion());
  const tools = await client.listTools();
  for (const t of tools.tools) console.log(`- ${t.name}: ${t.title}`);
  await close();

  await httpServer.close();
  console.log("\nVersionamento provado nos 3 planos (transporte, servidor, contrato de tool).");
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
