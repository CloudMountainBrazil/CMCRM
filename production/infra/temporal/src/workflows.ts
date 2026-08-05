import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "./activities.js";

const { runSlaSweep } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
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
