import { sql, type Kysely } from "kysely";
import { withScheduler, withTenant, type Database } from "db";

/**
 * F4 do CMIaM, C6 — retenção de `iam_contingency_event` (regra 2 do plano F4; doc 02 §12 e §13).
 *
 *  - Pendente (sem `reconciled_at`) NUNCA apaga por idade. A pendência acima de 24 h gera alerta
 *    (`alertStale`, na volta da sonda) e o evento fica guardado até o CMIaM confirmar.
 *  - Confirmado (todo `outcome` diferente de `retry` grava `reconciled_at`, que é o `confirmed_at` do
 *    plano) apaga 90 dias DEPOIS da confirmação, alinhado a `security_event` (CMIaM 0015) e à D-14.
 *    `rejected` já gravou auditoria (`contingency.reconciled`) e alerta ao sino ANTES de a linha ser
 *    confirmada, então o que ela dizia sobrevive na trilha de 180 dias.
 *  - Idade FIXA no código, não política da organização: a organização não escolhe guardar menos nem
 *    mais. Job em lote (`BATCH` linhas por transação) pela role `cmcrm_retention`, que só tem SELECT e
 *    DELETE nesta tabela (migration 0135) e opera sob a RLS da organização.
 *
 * Só ids e época: nada aqui lê nome, e-mail, código ou senha.
 */
export const CONTINGENCY_EVENT_RETENTION_DAYS = 90;
export const CONTINGENCY_EVENT_BATCH = 500;

export interface ContingencyEventRetentionResult {
  organizationsScanned: number;
  deleted: number;
}

export async function purgeConfirmedContingencyEvents(params: {
  db: Kysely<Database>;
  /** Pool da role `cmcrm_retention`. */
  retentionDb: Kysely<Database>;
  organizationId?: string;
  /** Relógio injetável (teste). */
  now?: () => number;
  batchSize?: number;
}): Promise<ContingencyEventRetentionResult> {
  const now = params.now ?? Date.now;
  const batch = params.batchSize ?? CONTINGENCY_EVENT_BATCH;
  const cutoff = new Date(now() - CONTINGENCY_EVENT_RETENTION_DAYS * 86_400_000).toISOString();

  const organizacoes = params.organizationId
    ? [{ id: params.organizationId }]
    : await withScheduler(params.db, (trx) => trx.selectFrom("organizations").select("id").execute());

  let deleted = 0;
  for (const { id: organizationId } of organizacoes) {
    for (;;) {
      const n = await withTenant(
        params.retentionDb,
        { organizationId, actorService: "cmiam-retention" },
        async (trx) => {
          const r = await sql`
            delete from iam_contingency_event
             where organization_id = ${organizationId}
               and contingency_event_id in (
                 select contingency_event_id
                   from iam_contingency_event
                  where organization_id = ${organizationId}
                    and reconciled_at is not null
                    and reconciled_at < ${cutoff}::timestamptz
                  order by reconciled_at
                  limit ${batch})
          `.execute(trx);
          return Number(r.numAffectedRows ?? 0);
        },
      );
      deleted += n;
      if (n < batch) break;
    }
  }
  return { organizationsScanned: organizacoes.length, deleted };
}
