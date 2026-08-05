import "dotenv/config";
import { createAgentRuntime } from "../src/agents/runtime.js";
import { createToolRegistry } from "../src/tools/registry.js";
import { createInMemoryApprovalGateway } from "../src/agents/approval.js";
import { getOpportunityTool, listOpportunitiesTool } from "../src/tools/crm-tools.js";
import { createAnthropicModelProvider } from "../src/providers/anthropic.js";
import type { AgentDefinition } from "../src/ports.js";

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY ausente no .env");

  const toolRegistry = createToolRegistry();
  toolRegistry.register(getOpportunityTool);
  toolRegistry.register(listOpportunitiesTool);

  const runtime = createAgentRuntime(toolRegistry, createInMemoryApprovalGateway());

  const agent: AgentDefinition = {
    name: "qualificacao-prova-tool-call",
    version: "1.0.0",
    systemPrompt:
      "Você é o agente de qualificação do CMCRM. Para responder sobre oportunidades, SEMPRE use a " +
      "ferramenta listOpportunities ou getOpportunity - nunca invente dados.",
    toolAllowlist: ["getOpportunity", "listOpportunities"],
    model: createAnthropicModelProvider(apiKey, "claude-haiku-4-5"),
    limits: { maxSteps: 4, maxTokens: 4000, maxCostUsd: 0.2, timeoutMs: 30_000 },
  };

  const ctx = { organizationId: "org-acme", userId: "user-teste" };
  const result = await runtime.run(agent, ctx, "Quais oportunidades estão em aberto para o meu tenant? Me dê o valor total.");

  console.log("=== prova: tool call real (agente + tool nativa tipada) ===");
  console.log("stoppedReason:", result.stoppedReason);
  console.log("finalText:", result.finalText);
  console.log("steps:", result.steps);
  console.log("usage total:", result.usage);
  console.log("trace (steps):", JSON.stringify((result.trace as any).steps, null, 2));

  const toolCallSteps = (result.trace as any).steps.filter((s: any) => s.kind === "tool_call" && !s.detail.rejected);
  if (toolCallSteps.length === 0) {
    throw new Error("Nenhuma tool call real foi executada - a prova falhou.");
  }
  console.log(`\n${toolCallSteps.length} tool call(s) real(is) executada(s) com sucesso.`);
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
