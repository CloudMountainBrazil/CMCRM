import { proxyActivities, sleep, continueAsNew } from "@temporalio/workflow";
import type * as activities from "./activities.js";
import { msUntilNextRenewal } from "spike-08-google-workspace/src/gmail/watchRenewal.js";
import { SUBSCRIPTION_RENEWAL_BUFFER_MS } from "../graph/subscriptions.js";

const { renewSubscriptionActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "10 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 5,
  },
});

export interface SubscriptionRenewalWorkflowInput {
  subscriptionId: string;
  accessToken: string;
  expirationEpochMs: number;
}

/**
 * Doc 09 §3 "renovação" — mesmo desenho do `watchRenewalWorkflow` do Spike 8
 * (`spike-08-google-workspace/src/workflows/workflows.ts`): workflow de longa duração que dorme
 * (`sleep`, não polling) até o momento de renovar, com `continueAsNew` a cada ciclo (evita
 * crescimento sem limite do histórico de eventos — prática recomendada do Temporal para
 * workflows "para sempre"). A função de temporização (`msUntilNextRenewal`) é IMPORTADA
 * diretamente do Spike 8, não reimplementada — já foi desenhada de propósito para ser genérica a
 * qualquer expiração em epoch ms (confirmado no handoff deste spike). O que muda aqui é só o
 * BUFFER passado a ela (`SUBSCRIPTION_RENEWAL_BUFFER_MS`, 6h, em vez do padrão de 24h do Spike
 * 8) — ver `src/graph/subscriptions.ts` para o porquê (ciclo de vida de uma subscription do
 * Graph é ~2,94 dias, não 7 dias como o watch do Gmail; 24h de buffer seria desproporcional).
 *
 * PENDENTE de execução real: a Activity (`renewSubscriptionActivity`) precisa de um access token
 * real, obtido via refresh token real de uma subscription já criada de verdade.
 */
export async function subscriptionRenewalWorkflow(input: SubscriptionRenewalWorkflowInput): Promise<never> {
  await sleep(msUntilNextRenewal(input.expirationEpochMs, new Date(), SUBSCRIPTION_RENEWAL_BUFFER_MS));

  const newExpirationEpochMs = await renewSubscriptionActivity(input.subscriptionId, input.accessToken);

  return continueAsNew<typeof subscriptionRenewalWorkflow>({
    ...input,
    expirationEpochMs: newExpirationEpochMs,
  });
}
