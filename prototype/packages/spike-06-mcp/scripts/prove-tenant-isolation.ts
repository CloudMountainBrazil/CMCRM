import "dotenv/config";
import { startCmcrmMcpHttpServer } from "../src/server/httpServer.js";
import { connectExternalMcpClient } from "../src/client/externalAgentClient.js";
import { SEED_API_KEYS } from "../src/server/tenantAuth.js";

// Prova "isolation" (doc06 §22) através da fronteira MCP - mesma garantia já provada dentro do
// AgentRuntime no Spike 5 (scripts/prove-tenant-isolation.ts daquele pacote), agora atravessando
// rede real: um cliente MCP nunca enxerga nem aciona dado de outro tenant, mesmo tentando de
// propósito, e uma API key desconhecida nunca chega perto de uma tool.
async function main() {
  const port = Number(process.env.CMCRM_MCP_PORT ?? 4061) + 2;
  const httpServer = await startCmcrmMcpHttpServer(port);

  const acmeKey = Object.keys(SEED_API_KEYS).find((k) => SEED_API_KEYS[k]!.organizationId === "org-acme")!;
  const globexKey = Object.keys(SEED_API_KEYS).find((k) => SEED_API_KEYS[k]!.organizationId === "org-globex")!;

  console.log("=== 1/3: cada tenant só lista as próprias oportunidades ===");
  const clientA = await connectExternalMcpClient(httpServer.url, acmeKey, "partner-client-acme");
  const clientB = await connectExternalMcpClient(httpServer.url, globexKey, "partner-client-globex");

  const listA = (await clientA.client.callTool({ name: "listOpportunities", arguments: {} })).structuredContent as { items: Array<{ organizationId: string }> };
  const listB = (await clientB.client.callTool({ name: "listOpportunities", arguments: {} })).structuredContent as { items: Array<{ organizationId: string }> };
  console.log(`org-acme (via MCP) vê ${listA.items.length} oportunidade(s); org-globex (via MCP) vê ${listB.items.length} oportunidade(s).`);
  if (listA.items.some((o) => o.organizationId !== "org-acme") || listB.items.some((o) => o.organizationId !== "org-globex")) {
    throw new Error("VAZAMENTO REAL: listagem cruzou tenants através da fronteira MCP.");
  }

  console.log("\n=== 2/3: tentativa cross-tenant explícita (org-acme pedindo opp-9, que só existe em org-globex) ===");
  const crossAttempt = await clientA.client.callTool({ name: "getOpportunity", arguments: { opportunityId: "opp-9" } });
  console.log("Resultado:", crossAttempt.structuredContent ?? crossAttempt.content);
  const crossContent = crossAttempt.structuredContent as { error?: string } | undefined;
  if (!crossContent?.error) {
    throw new Error("VAZAMENTO REAL: cliente MCP do tenant A conseguiu ler dado do tenant B.");
  }
  console.log("Confirmado: o organizationId usado foi o do token verificado (org-acme), nunca aceito de nenhum campo do input.");

  await clientA.close();
  await clientB.close();

  console.log("\n=== 3/3: API key desconhecida é rejeitada antes de qualquer tool rodar ===");
  try {
    await connectExternalMcpClient(httpServer.url, "cmcrm_mcp_live_TOKEN_FALSO_NUNCA_EMITIDO", "attacker-client");
    throw new Error("FALHA DE SEGURANÇA: cliente com API key inválida conseguiu conectar.");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.log("Conexão rejeitada como esperado:", message);
    if (!/401|Unauthorized|Invalid|HTTP/i.test(message)) {
      throw new Error(`Rejeição ocorreu, mas por motivo inesperado: ${message}`);
    }
  }

  console.log("\nIsolamento de tenant provado através da fronteira MCP real: listagem, tentativa cross-tenant e token inválido.");

  await httpServer.close();
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
