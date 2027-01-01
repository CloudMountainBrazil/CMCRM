import type { WorkflowClient } from "@temporalio/client";

/** O CMPCP não respondeu e o worker vai tentar de novo: `em` é a hora da próxima, se houver. */
export interface TentativaPendente {
  em: string | null;
}

/**
 * Lê do Temporal, que é quem agenda a repetição: nada é gravado a cada tentativa. `null` quando
 * não há falha de envio em curso ou quando não deu para saber.
 */
export async function tentativaPendente(
  client: WorkflowClient,
  workflowId: string,
): Promise<TentativaPendente | null> {
  const descricao = await client.getHandle(workflowId).describe();
  if (descricao.status.name !== "RUNNING") return null;
  const parada = descricao.raw.pendingActivities?.find((a) =>
    /CMPCP/.test(a.lastFailure?.message ?? ""),
  );
  if (!parada) return null;
  const hora = parada.nextAttemptScheduleTime ?? parada.scheduledTime;
  return {
    em: hora?.seconds ? new Date(Number(hora.seconds.toString()) * 1000).toISOString() : null,
  };
}
