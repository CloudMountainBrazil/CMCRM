import { fileURLToPath } from "node:url";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aiAgentRunWorkflow } from "../src/workflows.js";
import type { RunAiAgentActivityInput } from "../src/activities.js";

/**
 * Achado real (13/10/2026): `aiAgentRunWorkflow` era só `return runAiAgentActivity(input)`, sem
 * try/catch. Quando as 3 tentativas do retry (workflows.ts) se esgotavam depois de falha
 * transitória em TODOS os provedores, a exceção subia sem que nenhum `finishAiRun` interno
 * tivesse gravado um status terminal — o workflow virava Failed e a linha de `ai_runs` ficava em
 * 'em_execucao' para sempre (rodando na tela, pra sempre). Esta suíte prova o conserto: o mesmo
 * molde de `cnpjOcrWorkflow`, try/catch real, fechando a linha com 'falha' no catch.
 *
 * Mesmo padrão de `sla-sweep-workflow.spec.ts`: `TestWorkflowEnvironment.createTimeSkipping()`
 * sobe um servidor Temporal efêmero real (não mock), isolado do Temporal de dev.
 */
const workflowsPath = fileURLToPath(new URL("../src/workflows.ts", import.meta.url));

function baseInput(): RunAiAgentActivityInput {
  return {
    runId: "11111111-1111-1111-1111-111111111111",
    organizationId: "22222222-2222-2222-2222-222222222222",
    agentKey: "assistente-comercial",
    targetType: null,
    targetId: null,
    mode: "real",
    requestedByUserEmail: "vendedor@exemplo.com",
    prompt: null,
  };
}

describe("aiAgentRunWorkflow: falha terminal fecha a linha de ai_runs (não trava 'em_execucao')", () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createTimeSkipping();
  }, 300_000);

  afterAll(async () => {
    await env?.teardown();
  });

  it("runAiAgentActivity esgota as 3 tentativas: o catch chama a Activity de finalização com a mensagem real do erro, e o workflow COMPLETA (nunca fica Failed)", async () => {
    let attempts = 0;
    let finishCalledWith: { organizationId: string; runId: string; errorMessage: string } | null = null;

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: "test-ai-agent-run-terminal-failure",
      workflowsPath,
      activities: {
        runAiAgentActivity: async () => {
          attempts += 1;
          throw new Error(`falha transitória simulada em todos os provedores (tentativa ${attempts})`);
        },
        finishAiRunOnWorkflowFailureActivity: async (input: { organizationId: string; runId: string; errorMessage: string }) => {
          finishCalledWith = input;
          return { status: "falha" };
        },
      },
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(aiAgentRunWorkflow, {
        workflowId: "test-ai-agent-run-terminal-failure",
        taskQueue: "test-ai-agent-run-terminal-failure",
        args: [baseInput()],
      }),
    );

    expect(attempts).toBe(3);
    expect(result).toEqual({ status: "falha" });
    expect(finishCalledWith).toMatchObject({
      organizationId: "22222222-2222-2222-2222-222222222222",
      runId: "11111111-1111-1111-1111-111111111111",
    });
    expect(finishCalledWith?.errorMessage).toMatch(/falha transitória simulada em todos os provedores \(tentativa 3\)/);
  });
});
