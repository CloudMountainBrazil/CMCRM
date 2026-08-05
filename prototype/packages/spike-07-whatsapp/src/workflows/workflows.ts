import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "./activities.js";
import type { SendMessageResult, SendTemplateInput } from "../graph/client.js";

const { sendTemplateWithRetryActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 seconds",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 5,
  },
});

/**
 * Prova de reentrega/backoff real (doc 09 §3 "retry") — reaproveita o mesmo padrão de
 * `durableAgentRunWorkflow` do Spike 5: o cliente que inicia este workflow encerra o processo
 * logo em seguida (ver `scripts/start-retry-workflow.ts`), e a política de retry configurada
 * acima é do próprio Temporal, orquestrada inteiramente pelo servidor/worker, sem qualquer
 * processo cliente vivo durante as tentativas.
 */
export async function sendWhatsappTemplateWorkflow(input: SendTemplateInput): Promise<SendMessageResult> {
  return sendTemplateWithRetryActivity(input);
}
