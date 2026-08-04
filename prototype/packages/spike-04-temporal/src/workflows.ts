import { proxyActivities, sleep, defineSignal, setHandler, patched } from "@temporalio/workflow";
import type * as activities from "./activities.js";

const { sendFollowUpNotification } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
});

const { markBackendFirstProof } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
});

const { flakyExternalCall } = proxyActivities<typeof activities>({
  startToCloseTimeout: "10 seconds",
  retry: {
    initialInterval: "1 second",
    backoffCoefficient: 2,
    maximumAttempts: 5,
  },
});

const { stepA, stepB } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
});

/**
 * Workflow real de 7 dias: um timer de longa duração de verdade no código
 * (não um timer curto disfarçado), seguido de uma activity. Provado de duas formas
 * (ver ADR): TestWorkflowEnvironment com time-skipping (determinismo do timer longo)
 * e leitura do código/worker rodando contra o servidor real.
 */
export async function sevenDayFollowUpWorkflow(input: activities.FollowUpInput): Promise<string> {
  await sleep("7 days");
  return sendFollowUpNotification(input);
}

export const cancelEarlySignal = defineSignal("cancelEarly");

/**
 * Prova do critério backend-first (doc 09 §1): timer real (tempo de relógio real,
 * não acelerado) rodando inteiramente no servidor Temporal + worker. O cliente que
 * inicia esta execução é encerrado (processo morre) logo após o start; o workflow
 * continua e completa sem qualquer processo cliente vivo.
 */
export async function backendFirstProofWorkflow(label: string, timerSeconds: number): Promise<string> {
  let cancelled = false;
  setHandler(cancelEarlySignal, () => {
    cancelled = true;
  });
  await sleep(`${timerSeconds} seconds`);
  if (cancelled) {
    return "cancelado antes de completar";
  }
  return markBackendFirstProof(label);
}

/**
 * Prova de retry: a activity `flakyExternalCall` falha de propósito nas duas
 * primeiras tentativas (erro real lançado, não simulado por fora) e só é bem-sucedida
 * na terceira — a política de retry do proxyActivities acima é o que faz o Temporal
 * tentar de novo automaticamente, sem esse workflow ter nenhum try/catch manual.
 */
export async function retryDemoWorkflow(callId: string): Promise<string> {
  return flakyExternalCall(callId);
}

/**
 * Prova de upgrade/versionamento em produção (doc 06 §9.1 "versionamento").
 *
 * Estado ATUAL do arquivo = v2 (pós-upgrade). O ADR documenta o diff real
 * (`/tmp/spike04-evidence/workflows.v1.ts` no host de dev): a v1 chamava `stepA()`
 * incondicionalmente; o `patched()` abaixo foi adicionado e o worker reiniciado
 * ENQUANTO uma execução (`upgrade-demo-old`, iniciada sob v1) ainda dormia no timer.
 *
 * - `upgrade-demo-old`: histórico já tem o ActivityTaskScheduled(stepA) gravado sob
 *   v1, sem nenhum marker "use-step-b". Ao ser replayada por este código v2,
 *   `patched()` não encontra marker antes deste ponto no histórico → retorna `false`
 *   → reexecuta o branch antigo (stepA), batendo com o histórico já gravado. A
 *   execução em andamento não quebra mesmo só existindo código v2 no worker.
 * - `upgrade-demo-new`: iniciada só depois do worker já rodar v2, sem histórico
 *   anterior nesse ponto → `patched()` roda "ao vivo" (não é replay), retorna `true`
 *   na primeira vez e grava o marker → branch novo (stepB).
 */
export async function upgradeDemoWorkflow(sleepSeconds: number): Promise<string> {
  let branch: string;
  if (patched("use-step-b")) {
    branch = await stepB();
  } else {
    branch = await stepA();
  }
  await sleep(`${sleepSeconds} seconds`);
  return branch;
}
