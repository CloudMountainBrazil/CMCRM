import "dotenv/config";
import { createAgentRuntime } from "../src/agents/runtime.js";
import { createToolRegistry } from "../src/tools/registry.js";
import { createInMemoryApprovalGateway } from "../src/agents/approval.js";
import { createAnthropicModelProvider } from "../src/providers/anthropic.js";
import { createOpenAiModelProvider } from "../src/providers/openai.js";
import type { AgentDefinition } from "../src/ports.js";

// Prova de fallback REAL entre providers (doc06 §22 Spike08, critério "fallback") - o modelo
// primário usa um model id inválido de propósito, então a Anthropic responde com um erro HTTP
// real (não simulado em código) classificado como `invalid_model`; o circuito de falha
// (src/agents/budget.ts) abre depois de 1 falha e o AgentRuntime troca para o fallbackModel, que
// completa a chamada de verdade.
async function main() {
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!anthropicKey || !openaiKey) throw new Error("ANTHROPIC_API_KEY e OPENAI_API_KEY precisam estar no .env");

  const brokenPrimary = createAnthropicModelProvider(anthropicKey, "claude-model-que-nao-existe-de-verdade");
  const realFallback = createOpenAiModelProvider(openaiKey, "gpt-4o-mini");

  const toolRegistry = createToolRegistry();
  const runtime = createAgentRuntime(toolRegistry, createInMemoryApprovalGateway());

  const agent: AgentDefinition = {
    name: "prova-fallback",
    version: "1.0.0",
    systemPrompt: "Responda em português, em uma frase curta.",
    toolAllowlist: [],
    model: brokenPrimary,
    fallbackModel: realFallback,
    limits: { maxSteps: 3, maxTokens: 2000, maxCostUsd: 0.2, timeoutMs: 30_000 },
  };

  const ctx = { organizationId: "org-acme", userId: "user-teste" };
  const result = await runtime.run(agent, ctx, "Em uma frase, por que multi-tenancy com RLS é importante num CRM SaaS?");

  console.log("=== prova: fallback real entre providers ===");
  console.log("stoppedReason:", result.stoppedReason);
  console.log("finalText:", result.finalText);
  console.log("trace (steps):", JSON.stringify((result.trace as any).steps, null, 2));

  const fallbackStep = (result.trace as any).steps.find((s: any) => s.kind === "circuit_fallback");
  if (!fallbackStep) throw new Error("Nenhum evento de circuit_fallback registrado - o fallback não foi acionado.");
  if (result.stoppedReason !== "completed") throw new Error(`Esperava "completed" após fallback, obteve "${result.stoppedReason}".`);

  console.log("\nFallback confirmado:", fallbackStep.detail);
  console.log("A resposta final veio do fallback (OpenAI), depois de uma falha real do primário (Anthropic, model id inválido).");
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
