import "dotenv/config";
import { startCmcrmMcpHttpServer } from "../src/server/httpServer.js";
import { connectExternalMcpClient } from "../src/client/externalAgentClient.js";
import { SEED_API_KEYS } from "../src/server/tenantAuth.js";

// Prova "Streamable HTTP" + "external agent" (doc06 §22) com uma chamada real de tool
// ponta-a-ponta: processo cliente independente -> HTTP real (loopback, mas TCP/HTTP de verdade,
// não transporte in-memory) -> sessão Streamable HTTP -> JSON-RPC `tools/call` -> tool nativa do
// Spike 5 executando de verdade -> resposta real de volta pelo mesmo transporte.
async function main() {
  const port = Number(process.env.CMCRM_MCP_PORT ?? 4061) + 1;
  const httpServer = await startCmcrmMcpHttpServer(port);

  const acmeKey = Object.keys(SEED_API_KEYS).find((k) => SEED_API_KEYS[k]!.organizationId === "org-acme")!;
  const { client, close } = await connectExternalMcpClient(httpServer.url, acmeKey);

  console.log("=== tools/call listOpportunities ===");
  const listResult = await client.callTool({ name: "listOpportunities", arguments: {} });
  console.log("content:", listResult.content);
  console.log("structuredContent:", listResult.structuredContent);
  const items = (listResult.structuredContent as { items: Array<{ id: string; organizationId: string }> }).items;
  if (!Array.isArray(items) || items.length !== 2 || items.some((o) => o.organizationId !== "org-acme")) {
    throw new Error("Resultado real de listOpportunities não bate com o esperado para org-acme.");
  }

  console.log("\n=== tools/call getOpportunity(opp-1) ===");
  const getResult = await client.callTool({ name: "getOpportunity", arguments: { opportunityId: "opp-1" } });
  console.log("structuredContent:", getResult.structuredContent);
  if ((getResult.structuredContent as { companyName?: string }).companyName !== "Acme Rodovias") {
    throw new Error("Resultado real de getOpportunity não bate com o dado esperado.");
  }

  console.log("\nChamada real via Streamable HTTP confirmada: 2 tool calls reais, dado real do CRM (fake DB do Spike 5), sem mock de protocolo.");

  await close();
  await httpServer.close();
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
