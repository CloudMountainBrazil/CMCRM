import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "./activities.js";

const { runSlaSweep } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

const { ingestWhatsappMessage } = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 seconds",
  retry: { initialInterval: "2 seconds", backoffCoefficient: 2, maximumAttempts: 5 },
});

/**
 * Alvo de um Temporal Schedule (`ensure-schedule.ts`), não um loop com `sleep()` — cada
 * disparo do Schedule é uma execução curta e completa deste workflow (mesmo padrão que
 * qualquer varredura periódica real usaria; `sleep()`/timer longo, provado no Spike 4, é
 * para espera de negócio DENTRO de uma execução, ex. follow-up de 7 dias, não para
 * "rodar de novo daqui a X minutos" — isso é o papel do Schedule). Retry via
 * `proxyActivities` (ADR 0003 padrão 2): se `runSlaSweep` falhar (ex. Postgres
 * momentaneamente indisponível), o Temporal tenta de novo sozinho, sem `try/catch` manual.
 */
export async function slaSweepWorkflow(): Promise<activities.SlaSweepResult> {
  return runSlaSweep();
}

/**
 * Fase 5 (doc 10 §3): alvo de execução ASSÍNCRONA disparada pelo webhook real do WhatsApp
 * (`CommunicationsWebhookController`, `client.start`, não `client.execute` — o controller
 * responde 200 ao Meta sem esperar o workflow terminar, doc 10 §3 "webhook deve responder
 * rápido"). Retry via `proxyActivities` cobre o caso real de o Postgres estar
 * momentaneamente indisponível quando uma mensagem chega — mesma garantia de durabilidade já
 * provada em `slaSweepWorkflow` (ADR 0003).
 */
export async function ingestWhatsappMessageWorkflow(
  input: activities.IngestWhatsappMessageInput,
): Promise<activities.IngestWhatsappMessageResult> {
  return ingestWhatsappMessage(input);
}
