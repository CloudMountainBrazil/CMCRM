import "dotenv/config";
import { startThirdPartyMcpServer, THIRD_PARTY_API_KEY } from "../src/external-server/thirdPartyMcpServer.js";
import { createExternalMcpToolSource } from "../src/adapters/externalMcpToolSource.js";
import { createToolRegistry } from "spike-05-ai-runtime/src/tools/registry.js";
import { listOpportunitiesTool } from "spike-05-ai-runtime/src/tools/crm-tools.js";

// Prova a direção B da fronteira (CMCRM consome um MCP externo) e a coexistência com tools
// nativas dentro do MESMO ToolRegistry do Spike 5 - sem nenhuma mudança no `ports.ts` nem no
// `registry.ts` daquele pacote (import direto, nenhum fork).
async function main() {
  const port = Number(process.env.THIRD_PARTY_MCP_PORT ?? 4062);
  const thirdParty = await startThirdPartyMcpServer(port);
  console.log(`Servidor MCP de terceiro (fora do CMCRM) real, ouvindo em ${thirdParty.url}`);

  const externalFxTool = await createExternalMcpToolSource({
    serverUrl: thirdParty.url,
    apiKey: THIRD_PARTY_API_KEY,
    remoteToolName: "getUsdBrlExchangeRate",
  });
  console.log(`\nTool remota descoberta via tools/list e adaptada para ToolDefinition local: "${externalFxTool.name}"`);

  const registry = createToolRegistry();
  registry.register(listOpportunitiesTool); // tool nativa, Spike 5
  registry.register(externalFxTool); // tool cuja origem é um servidor MCP externo (Spike 6)

  const ctx = { organizationId: "org-acme", userId: "user-a" };

  console.log("\n=== Chamando a tool NATIVA através do registry ===");
  const nativeResult = await registry.get("listOpportunities")!.execute({}, ctx);
  console.log(nativeResult);

  console.log("\n=== Chamando a tool de ORIGEM MCP EXTERNA através do MESMO registry, mesmo método .execute() ===");
  const externalResult = await registry.get(externalFxTool.name)!.execute({}, ctx);
  console.log(externalResult);

  if (!(externalResult as { rate?: number }).rate) {
    throw new Error("Tool de origem MCP externa não retornou o dado esperado do provedor de câmbio.");
  }

  console.log("\nConfirmado: tool nativa e tool de origem MCP externa coexistem no mesmo ToolRegistry, chamadas pelo mesmo caminho de código - MCP não substituiu nem duplicou o mecanismo de tools nativas do Spike 5, só alimentou o registry com mais uma origem.");

  await thirdParty.close();
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
