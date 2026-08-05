import "dotenv/config";
import { createAgentRuntime } from "../agents/runtime.js";
import { createToolRegistry } from "../tools/registry.js";
import { createInMemoryApprovalGateway } from "../agents/approval.js";
import { getOpportunityTool, listOpportunitiesTool } from "../tools/crm-tools.js";
import { resolveModelProvider, resolveFallbackChain } from "../providers/resolve.js";
import type { AgentDefinition } from "../ports.js";

// Executa um passo de agente de IA DENTRO de uma Activity do Temporal - nunca dentro da função
// de workflow (código de workflow roda num sandbox determinístico do Temporal, sem I/O de rede
// permitido; uma chamada HTTP real a um provider de IA só pode acontecer aqui). Isto é o que
// prova o critério backend-first (doc 09 §1) para "execução de agente de IA" especificamente:
// o processo cliente que iniciou o workflow pode morrer, e esta activity (chamada real ao
// provider incluída) continua rodando no worker, orquestrada pelo servidor Temporal.
export interface DurableAgentRunInput {
  organizationId: string;
  userId: string;
  userMessage: string;
}

export interface DurableAgentRunOutput {
  finalText: string;
  stoppedReason: string;
  totalUsage: { inputTokens: number; outputTokens: number; costUsd: number };
  modelUsed: string;
}

export async function runAgentStepActivity(input: DurableAgentRunInput): Promise<DurableAgentRunOutput> {
  const ctx = { organizationId: input.organizationId, userId: input.userId };

  const toolRegistry = createToolRegistry();
  toolRegistry.register(getOpportunityTool);
  toolRegistry.register(listOpportunitiesTool);

  const [primary, secondary] = resolveFallbackChain(ctx);
  const { provider: model } = resolveModelProvider(ctx, primary.provider, primary.modelId);
  const { provider: fallbackModel } = resolveModelProvider(ctx, secondary.provider, secondary.modelId);

  const agent: AgentDefinition = {
    name: "qualificacao-durable-demo",
    version: "1.0.0",
    systemPrompt:
      "Você é o agente de qualificação do CMCRM. Responda de forma objetiva, em português, usando as ferramentas disponíveis quando precisar de dados reais do CRM.",
    toolAllowlist: ["getOpportunity", "listOpportunities"],
    model,
    fallbackModel,
    limits: { maxSteps: 4, maxTokens: 4000, maxCostUsd: 0.5, timeoutMs: 60_000 },
  };

  const runtime = createAgentRuntime(toolRegistry, createInMemoryApprovalGateway());
  const result = await runtime.run(agent, ctx, input.userMessage);

  return {
    finalText: result.finalText,
    stoppedReason: result.stoppedReason,
    totalUsage: result.usage,
    modelUsed: model.id,
  };
}
