import { randomUUID } from "node:crypto";
import type { AgentDefinition, AgentRunResult, AgentRuntime, TenantContext, ToolRegistry, ApprovalGateway } from "../ports.js";
import { RunTrace } from "./trace.js";
import { BudgetTracker, RunScopedCircuitBreaker } from "./budget.js";

// Implementação própria do AgentRuntime (doc 06 §11.2/§11.5/§11.6) - a decisão de arquitetura
// central provada neste spike: os ModelProvider.generateText() NUNCA recebem `execute` nas
// tools (ver src/providers/base.ts), então a SDK sempre devolve o controle para cá antes de
// qualquer efeito colateral acontecer. Este loop manual é o único lugar em todo o runtime onde
// uma tool call vira uma execução real - é aqui que allowlist, risco, aprovação, budget,
// timeout, trace e handoff são aplicados de verdade, não como decoração em volta da SDK.
export function createAgentRuntime(toolRegistry: ToolRegistry, approvalGateway: ApprovalGateway): AgentRuntime {
  return {
    async run(agent: AgentDefinition, ctx: TenantContext, userMessage: string): Promise<AgentRunResult> {
      const runId = randomUUID();
      const trace = new RunTrace(runId, agent.name, agent.version, ctx.organizationId);
      const budget = new BudgetTracker(agent.limits);
      const circuit = new RunScopedCircuitBreaker(1);

      const messages: Array<{ role: "user" | "assistant"; content: string }> = [{ role: "user", content: userMessage }];
      const allowedTools = toolRegistry.listAllowed(agent.toolAllowlist);
      const toolSpecs = allowedTools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));

      let currentModel = agent.model;
      let usedFallback = false;

      const finish = (stoppedReason: AgentRunResult["stoppedReason"], finalText: string): AgentRunResult => ({
        runId,
        finalText,
        steps: budget.snapshot().steps,
        usage: trace.usage,
        stoppedReason,
        trace: trace.toJSON(),
      });

      // maxSteps aqui é um teto de segurança contra loop infinito de verdade (bug de lógica),
      // não o mesmo número que agent.limits.maxSteps (que já é checado por budget.checkBeforeStep
      // a cada iteração) - existe só para garantir que este `for` sempre termina mesmo se o
      // budget tracker tiver um bug.
      for (let iteration = 0; iteration < agent.limits.maxSteps + 5; iteration++) {
        const budgetStatus = budget.checkBeforeStep();
        if (budgetStatus !== "ok") {
          trace.record("budget_stop", { reason: budgetStatus, snapshot: budget.snapshot() });
          return finish(budgetStatus, "");
        }

        let result;
        try {
          result = await currentModel.generateText({ system: agent.systemPrompt, messages, tools: toolSpecs, maxOutputTokens: 1024 });
          circuit.recordSuccess();
        } catch (err) {
          circuit.recordFailure();
          trace.record("model_call", { providerId: currentModel.id, error: err instanceof Error ? err.message : String(err) });
          if (circuit.isOpen && agent.fallbackModel && !usedFallback) {
            trace.record("circuit_fallback", { from: currentModel.id, to: agent.fallbackModel.id });
            currentModel = agent.fallbackModel;
            usedFallback = true;
            continue;
          }
          return finish("circuit_open", "");
        }

        trace.record(
          "model_call",
          { providerId: currentModel.id, text: result.text, toolCalls: result.toolCalls, finishReason: result.finishReason },
          result.usage
        );
        budget.recordStep(result.usage);

        if (result.toolCalls.length === 0) {
          return finish("completed", result.text);
        }

        messages.push({ role: "assistant", content: result.text || `[chamando ferramenta(s): ${result.toolCalls.map((t) => t.toolName).join(", ")}]` });

        let handedOff = false;
        for (const call of result.toolCalls) {
          const toolDef = toolRegistry.get(call.toolName);
          // Defesa em profundidade: mesmo que a SDK só tenha visto as tools do allowlist, o
          // allowlist é checado de novo aqui antes de qualquer execução real - nunca confiar
          // apenas no que foi oferecido ao modelo.
          if (!agent.toolAllowlist.includes(call.toolName) || !toolDef) {
            trace.record("tool_call", { toolName: call.toolName, input: call.input, rejected: true, reason: "not_in_allowlist" });
            messages.push({ role: "user", content: `[sistema] Ferramenta "${call.toolName}" não autorizada para este agente. Não tente novamente.` });
            continue;
          }

          if (call.toolName === "requestHandoffToHuman") {
            trace.record("handoff", { input: call.input });
            handedOff = true;
            continue;
          }

          if (toolDef.requiresApproval) {
            const approvalReq = await approvalGateway.request({
              organizationId: ctx.organizationId,
              toolName: call.toolName,
              input: call.input,
              reason: `Agente "${agent.name}" (v${agent.version}) solicitou executar "${call.toolName}".`,
            });
            trace.record("approval_wait", { approvalId: approvalReq.id, toolName: call.toolName, input: call.input });
            const resolved = await approvalGateway.waitForResolution(approvalReq.id, agent.limits.timeoutMs);
            trace.record("approval_result", { approvalId: resolved.id, status: resolved.status, resolvedBy: resolved.resolvedBy });
            if (resolved.status !== "approved") {
              return finish("approval_rejected", result.text);
            }
          }

          try {
            const output = await toolDef.execute(call.input, ctx);
            trace.record("tool_call", { toolName: call.toolName, input: call.input, output });
            messages.push({ role: "user", content: `[resultado de ${call.toolName}] ${JSON.stringify(output)}` });
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            trace.record("tool_call", { toolName: call.toolName, input: call.input, error: message });
            messages.push({ role: "user", content: `[erro em ${call.toolName}] ${message}` });
          }
        }

        if (handedOff) {
          return finish("handoff", result.text);
        }
      }

      return finish("max_steps", "");
    },
  };
}
