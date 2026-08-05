import { createAgentRuntime } from "spike-05-ai-runtime/src/agents/runtime.js";
import { createToolRegistry } from "spike-05-ai-runtime/src/tools/registry.js";
import { createInMemoryApprovalGateway } from "spike-05-ai-runtime/src/agents/approval.js";
import { requestHandoffToHumanTool, listOpportunitiesTool } from "spike-05-ai-runtime/src/tools/crm-tools.js";
import { resolveModelProvider, resolveFallbackChain } from "spike-05-ai-runtime/src/providers/resolve.js";
import type { AgentDefinition, TenantContext } from "spike-05-ai-runtime/src/ports.js";
import { mapAgentResultToHandoffDecision, type HandoffBridgeResult } from "./mapResult.js";

/**
 * Bridge entre uma mensagem inbound de WhatsApp (número de equipe, doc 01 §12.1) e o
 * AgentRuntime real do Spike 5 — reaproveita literalmente o mecanismo de handoff já provado no
 * ADR 0005 §3.11 (tool `requestHandoffToHuman`, `stoppedReason: "handoff"`), em vez de inventar
 * um mecanismo de transferência próprio para o canal WhatsApp. Roda contra um provider de IA
 * real; não precisa de nenhuma credencial de WhatsApp para ser exercitado (só as chaves de IA
 * já provisionadas para o Spike 5, ADR 0005 §1). Número pessoal do vendedor nunca chama isto
 * (doc 01 §12.1 — o contato já é conhecido, sem Agente de Atendimento Inicial).
 */
export async function runInitialTriage(userMessage: string, ctx: TenantContext): Promise<HandoffBridgeResult> {
  const toolRegistry = createToolRegistry();
  toolRegistry.register(listOpportunitiesTool);
  toolRegistry.register(requestHandoffToHumanTool);

  const [primary, secondary] = resolveFallbackChain(ctx);
  const { provider: model } = resolveModelProvider(ctx, primary.provider, primary.modelId);
  const { provider: fallbackModel } = resolveModelProvider(ctx, secondary.provider, secondary.modelId);

  const agent: AgentDefinition = {
    name: "atendimento-inicial-whatsapp",
    version: "1.0.0",
    systemPrompt:
      "Você é o Agente de Atendimento Inicial do CMCRM no número de equipe do WhatsApp (doc 01 §12.2). Pode saudar, explicar o escopo, coletar dados e qualificar. Se o pedido exigir negociar desconto, confirmar preço especial, prometer entrega, aceitar cláusula contratual, ou qualquer coisa fora do que você pode decidir sozinho, chame requestHandoffToHuman em vez de tentar responder.",
    toolAllowlist: ["listOpportunities", "requestHandoffToHuman"],
    model,
    fallbackModel,
    limits: { maxSteps: 4, maxTokens: 2000, maxCostUsd: 0.2, timeoutMs: 30_000 },
  };

  const runtime = createAgentRuntime(toolRegistry, createInMemoryApprovalGateway());
  const result = await runtime.run(agent, ctx, userMessage);
  return mapAgentResultToHandoffDecision(result);
}
