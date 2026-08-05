import "dotenv/config";
import { createAgentRuntime } from "../src/agents/runtime.js";
import { createToolRegistry } from "../src/tools/registry.js";
import { createInMemoryApprovalGateway } from "../src/agents/approval.js";
import { getOpportunityTool, sendEmailToCustomerTool } from "../src/tools/crm-tools.js";
import { createAnthropicModelProvider } from "../src/providers/anthropic.js";
import type { AgentDefinition, ApprovalGateway } from "../src/ports.js";

function createAutoResolvingGateway(decision: "approved" | "rejected", delayMs: number): ApprovalGateway {
  const inner = createInMemoryApprovalGateway();
  return {
    ...inner,
    async request(req) {
      const created = await inner.request(req);
      setTimeout(() => {
        inner.resolve(created.id, decision, "humano-simulado-neste-script").catch(() => {});
      }, delayMs);
      return created;
    },
  };
}

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY ausente no .env");

  const toolRegistry = createToolRegistry();
  toolRegistry.register(getOpportunityTool);
  toolRegistry.register(sendEmailToCustomerTool);

  const ctx = { organizationId: "org-acme", userId: "user-teste" };
  const model = createAnthropicModelProvider(apiKey, "claude-haiku-4-5");

  console.log("=== 1/3: aprovação NEGADA por timeout (ninguém resolve) ===");
  {
    const runtime = createAgentRuntime(toolRegistry, createInMemoryApprovalGateway());
    const agent: AgentDefinition = {
      name: "prova-approval-timeout",
      version: "1.0.0",
      systemPrompt: "Envie um e-mail de follow-up para a oportunidade opp-1 usando a ferramenta sendEmailToCustomer.",
      toolAllowlist: ["sendEmailToCustomer"],
      model,
      limits: { maxSteps: 3, maxTokens: 3000, maxCostUsd: 0.2, timeoutMs: 800 },
    };
    const result = await runtime.run(agent, ctx, "Envie o follow-up para opp-1, assunto 'Follow-up', corpo 'Olá, tudo bem?'.");
    console.log("stoppedReason:", result.stoppedReason, "(esperado: approval_rejected)");
    if (result.stoppedReason !== "approval_rejected") throw new Error("Esperava approval_rejected por timeout.");
  }

  console.log("\n=== 2/3: aprovação NEGADA explicitamente por um humano ===");
  {
    const runtime = createAgentRuntime(toolRegistry, createAutoResolvingGateway("rejected", 150));
    const agent: AgentDefinition = {
      name: "prova-approval-rejected",
      version: "1.0.0",
      systemPrompt: "Envie um e-mail de follow-up para a oportunidade opp-1 usando a ferramenta sendEmailToCustomer.",
      toolAllowlist: ["sendEmailToCustomer"],
      model,
      limits: { maxSteps: 3, maxTokens: 3000, maxCostUsd: 0.2, timeoutMs: 5000 },
    };
    const result = await runtime.run(agent, ctx, "Envie o follow-up para opp-1, assunto 'Follow-up', corpo 'Olá, tudo bem?'.");
    console.log("stoppedReason:", result.stoppedReason, "(esperado: approval_rejected)");
    if (result.stoppedReason !== "approval_rejected") throw new Error("Esperava approval_rejected explícito.");
  }

  console.log("\n=== 3/3: aprovação CONCEDIDA - tool executa de verdade ===");
  {
    const runtime = createAgentRuntime(toolRegistry, createAutoResolvingGateway("approved", 150));
    const agent: AgentDefinition = {
      name: "prova-approval-approved",
      version: "1.0.0",
      systemPrompt: "Envie um e-mail de follow-up para a oportunidade opp-1 usando a ferramenta sendEmailToCustomer.",
      toolAllowlist: ["sendEmailToCustomer"],
      model,
      limits: { maxSteps: 3, maxTokens: 3000, maxCostUsd: 0.2, timeoutMs: 5000 },
    };
    const result = await runtime.run(agent, ctx, "Envie o follow-up para opp-1, assunto 'Follow-up', corpo 'Olá, tudo bem?'.");
    console.log("stoppedReason:", result.stoppedReason, "(esperado: completed)");
    const toolStep = (result.trace as any).steps.find((s: any) => s.kind === "tool_call" && s.detail.toolName === "sendEmailToCustomer");
    console.log("tool_call executado:", toolStep?.detail);
    if (result.stoppedReason !== "completed" || !toolStep?.detail?.output?.sent) {
      throw new Error("Esperava a tool executar de verdade após aprovação.");
    }
  }

  console.log("\n=== controle de budget: limite de PASSOS real (maxSteps=1) ===");
  {
    const runtime = createAgentRuntime(toolRegistry, createInMemoryApprovalGateway());
    const agent: AgentDefinition = {
      name: "prova-budget-max-steps",
      version: "1.0.0",
      systemPrompt: "Use a ferramenta getOpportunity para consultar opp-1 e depois resuma o resultado numa frase.",
      toolAllowlist: ["getOpportunity"],
      model,
      limits: { maxSteps: 1, maxTokens: 4000, maxCostUsd: 0.2, timeoutMs: 15_000 },
    };
    const result = await runtime.run(agent, ctx, "Consulte opp-1 e me diga o valor.");
    console.log("steps executados:", result.steps, "| stoppedReason:", result.stoppedReason, "(esperado: max_steps)");
    if (result.stoppedReason !== "max_steps") {
      throw new Error(`Esperava max_steps com maxSteps=1 e uma tool call no meio, obteve "${result.stoppedReason}".`);
    }
  }

  console.log("\nTodos os controles provados: aprovação (timeout/negada/concedida) e limite de passos, com chamadas reais de modelo em cada caso.");
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
