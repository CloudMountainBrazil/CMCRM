import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "./activities.js";
import type { DurableAgentRunInput, DurableAgentRunOutput } from "./activities.js";

const { runAgentStepActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: {
    initialInterval: "2 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 3,
  },
});

/**
 * Prova de execução durável de agente de IA (doc 09 §1, backend-first, critério explícito para
 * o Spike 5) - reaproveita o padrão já validado no Spike 4
 * (prototype/packages/spike-04-temporal/src/workflows.ts, backendFirstProofWorkflow): o cliente
 * que inicia este workflow encerra o processo logo em seguida (ver
 * scripts/prove-durable-agent-workflow.ts), e a chamada real ao provider de IA (dentro da
 * activity, nunca aqui na função de workflow) roda inteiramente no worker, orquestrada pelo
 * servidor Temporal - sem qualquer processo cliente vivo durante a execução.
 */
export async function durableAgentRunWorkflow(input: DurableAgentRunInput): Promise<DurableAgentRunOutput> {
  return runAgentStepActivity(input);
}
