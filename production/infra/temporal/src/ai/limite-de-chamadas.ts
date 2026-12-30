import { Context } from "@temporalio/activity";
import { sql, type Kysely } from "kysely";
import { LimiteDeChamadasDeIaError, LIMITE_DE_CHAMADAS_DE_IA } from "ai-gateway";
import { withTenant, type Database } from "db";

/** A execução é a do workflow: a repetição da Activity (e a Activity seguinte) somam no mesmo contador. */
function execucaoAtual(): string | undefined {
  try {
    const execucao = Context.current().info.workflowExecution;
    return execucao ? `${execucao.workflowId}/${execucao.runId}` : undefined;
  } catch {
    return undefined; // fora de uma Activity (teste direto de função).
  }
}

/** Reserva uma chamada ANTES de ela sair. Atômico: duas chamadas paralelas não passam do limite. */
export async function reservarChamadaDeIa(
  db: Kysely<Database>,
  organizationId: string,
  execucao: string,
): Promise<void> {
  const reservada = await withTenant(db, { organizationId }, async (trx) => {
    const r = await sql<{ calls: number }>`
      insert into ai_execution_calls (organization_id, execution_id)
      values (${organizationId}, ${execucao})
      on conflict (organization_id, execution_id)
      do update set calls = ai_execution_calls.calls + 1
      where ai_execution_calls.calls < ${LIMITE_DE_CHAMADAS_DE_IA}
      returning calls
    `.execute(trx);
    return r.rows.length > 0;
  });
  if (!reservada) throw new LimiteDeChamadasDeIaError();
}

/** Gancho do gateway para a execução em curso; `undefined` fora do Temporal. */
export function contadorDaExecucao(
  db: Kysely<Database>,
  organizationId: string,
): (() => Promise<void>) | undefined {
  const execucao = execucaoAtual();
  return execucao ? () => reservarChamadaDeIa(db, organizationId, execucao) : undefined;
}
