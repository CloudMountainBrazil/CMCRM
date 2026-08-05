import "dotenv/config";
import { startThirdPartyMcpServer, THIRD_PARTY_API_KEY } from "../src/external-server/thirdPartyMcpServer.js";
import { createExternalMcpToolSource } from "../src/adapters/externalMcpToolSource.js";
import { createToolRegistry } from "spike-05-ai-runtime/src/tools/registry.js";
import { listOpportunitiesTool } from "spike-05-ai-runtime/src/tools/crm-tools.js";
import { createAgentRuntime } from "spike-05-ai-runtime/src/agents/runtime.js";
import { createInMemoryApprovalGateway } from "spike-05-ai-runtime/src/agents/approval.js";
import { createAnthropicModelProvider } from "spike-05-ai-runtime/src/providers/anthropic.js";
import type { AgentDefinition } from "spike-05-ai-runtime/src/ports.js";

// Prova mais forte da coexistência: reaproveita o `AgentRuntime`/`ToolRegistry`/`ApprovalGateway`
// REAIS do Spike 5 (nenhum código de agente novo escrito neste spike) e roda um agente com uma
// chamada real a modelo (Anthropic) que decide sozinho chamar uma tool cuja origem é um servidor
// MCP externo - o mesmo loop de tool-calling do ADR 0005 (allowlist, budget, trace), sem
// nenhuma ramificação especial para "esta tool é MCP".
async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY ausente no .env - ver .env.example (mesma fonte do Spike 5, ADR 0005 §1).");

  const port = Number(process.env.THIRD_PARTY_MCP_PORT ?? 4062) + 1;
  const thirdParty = await startThirdPartyMcpServer(port);

  const externalFxTool = await createExternalMcpToolSource({
    serverUrl: thirdParty.url,
    apiKey: THIRD_PARTY_API_KEY,
    remoteToolName: "getUsdBrlExchangeRate",
  });

  const registry = createToolRegistry();
  registry.register(listOpportunitiesTool);
  registry.register(externalFxTool);

  const runtime = createAgentRuntime(registry, createInMemoryApprovalGateway());

  const agent: AgentDefinition = {
    name: "spike06-fx-aware-agent",
    version: "1.0.0",
    systemPrompt:
      "Você é um assistente do CMCRM. Para responder sobre cotação de câmbio, você DEVE usar a ferramenta getUsdBrlExchangeRate - nunca informe um valor de memória.",
    toolAllowlist: [listOpportunitiesTool.name, externalFxTool.name],
    model: createAnthropicModelProvider(apiKey, "claude-haiku-4-5"),
    limits: { maxSteps: 4, maxTokens: 4000, maxCostUsd: 0.05, timeoutMs: 30_000 },
  };

  const ctx = { organizationId: "org-acme", userId: "user-a" };
  const result = await runtime.run(agent, ctx, "Qual é a cotação atual de USD/BRL segundo a ferramenta de câmbio disponível? Responda só com o número.");

  console.log("finalText:", result.finalText);
  console.log("stoppedReason:", result.stoppedReason);
  console.log("usage:", result.usage);
  const trace = result.trace as { steps: Array<{ kind: string; detail: unknown }> };
  const toolCallSteps = trace.steps.filter((s) => s.kind === "tool_call");
  console.log("tool_call steps:", JSON.stringify(toolCallSteps, null, 2));

  const usedExternalTool = toolCallSteps.some((s) => JSON.stringify(s.detail).includes(externalFxTool.name));
  if (!usedExternalTool) {
    throw new Error("O agente não chamou a tool de origem MCP externa - reveja o prompt/allowlist.");
  }
  if (result.stoppedReason !== "completed") {
    throw new Error(`Run não completou (stoppedReason=${result.stoppedReason}).`);
  }
  if (!/5[.,]4\d/.test(result.finalText)) {
    console.warn("Aviso: resposta final não contém literalmente 5.42 - o modelo pode ter parafraseado; verificar manualmente.");
  }

  console.log("\nConfirmado com chamada real a modelo: o AgentRuntime do Spike 5, sem nenhuma alteração, executou uma tool cuja origem é um servidor MCP externo pelo mesmo loop usado para tools nativas.");

  await thirdParty.close();
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
