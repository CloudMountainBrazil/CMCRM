import { proxyActivities, sleep, continueAsNew } from "@temporalio/workflow";
import type * as activities from "./activities.js";
import { msUntilNextRenewal } from "../gmail/watchRenewal.js";

const { renewGmailWatchActivity, renewCalendarWatchActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "10 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 5,
  },
});

export interface WatchRenewalWorkflowInput {
  mailboxId: string;
  calendarId: string;
  gmailWatchExpirationMs: number;
  calendarWatchExpirationMs: number;
}

/**
 * Doc 09 §3 "renovação" — workflow de longa duração que garante que o watch do Gmail e o canal do
 * Calendar nunca expiram sem renovação, mesmo sem nenhum processo cliente vivo entre uma
 * renovação e outra (critério backend-first, doc 07 §2.19, já provado para timers longos no
 * Spike 4, ADR 0003 §Timer de 7 dias). Dorme (`sleep`, não polling) até o mais próximo dos dois
 * prazos de renovação, usando a MESMA função pura de `src/gmail/watchRenewal.ts` já testada sem
 * credencial (o mecanismo de Calendar devolve `expiration` no mesmo formato epoch ms, então a
 * lógica de "quando renovar" é genuinamente compartilhável, não uma coincidência de nome).
 *
 * Usa `continueAsNew` a cada renovação em vez de um loop infinito puro — prática recomendada do
 * Temporal para workflows "para sempre", evita que o histórico de eventos cresça sem limite.
 * PENDENTE de execução real: as duas Activities (`activities.ts`) precisam de credencial OAuth
 * real para de fato renovar; o workflow em si (temporização, continueAsNew) roda e é testável
 * hoje via `time-skipping test environment` do Temporal, mesmo padrão usado no Spike 4 — não
 * incluído neste scaffold porque exige o Temporal TestWorkflowEnvironment no CI, fora do escopo
 * de "provável sem credencial do Google" deste spike especificamente.
 */
export async function watchRenewalWorkflow(input: WatchRenewalWorkflowInput): Promise<never> {
  const gmailDelay = msUntilNextRenewal(input.gmailWatchExpirationMs);
  const calendarDelay = msUntilNextRenewal(input.calendarWatchExpirationMs);
  await sleep(Math.min(gmailDelay, calendarDelay));

  const next: WatchRenewalWorkflowInput = { ...input };
  if (gmailDelay <= calendarDelay) {
    next.gmailWatchExpirationMs = await renewGmailWatchActivity(input.mailboxId);
  }
  if (calendarDelay <= gmailDelay) {
    next.calendarWatchExpirationMs = await renewCalendarWatchActivity(input.calendarId);
  }

  return continueAsNew<typeof watchRenewalWorkflow>(next);
}
