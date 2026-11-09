import { sql, type Kysely, type Transaction } from "kysely";
import { withScheduler, withTenant, type Database } from "db";
import {
  executeCriarTarefa,
  executeNotificar,
  executePreencherCampo,
  type CriarTarefaPayload,
  type NotificarPayload,
  type PreencherCampoPayload,
} from "./actions.js";

export interface AutomationSweepResult {
  organizationsScanned: number;
  processed: number;
  succeeded: number;
  failed: number;
}

/** Teto por organização por disparo do sweep — mesmo raciocínio de paginação de qualquer varredura periódica deste produto: nunca processar uma fila ilimitada numa única activity. */
const BATCH_SIZE_PER_ORG = 50;

async function dispatchAction(
  trx: Transaction<Database>,
  organizationId: string,
  entityType: string,
  entityId: string,
  actionType: string,
  actionPayload: unknown,
): Promise<Record<string, unknown>> {
  switch (actionType) {
    case "criar_tarefa":
      return executeCriarTarefa(trx, organizationId, entityType, entityId, actionPayload as CriarTarefaPayload);
    case "notificar":
      return executeNotificar(trx, organizationId, actionPayload as NotificarPayload);
    case "preencher_campo":
      return executePreencherCampo(trx, organizationId, entityType, entityId, actionPayload as PreencherCampoPayload);
    default:
      throw new Error(`action_type desconhecido ou ainda não implementado nesta onda: ${actionType}`);
  }
}

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Outbox do motor de automação —
 * alvo de `automationSweepWorkflow` (workflows.ts), este por sua vez alvo de um Temporal
 * Schedule (`ensure-automation-sweep-schedule.ts`), mesmo desenho de `runSlaSweep`.
 *
 * Cada `automation_runs` 'pendente' é processado em SUA PRÓPRIA transação tenant-scoped,
 * travada com `SELECT ... FOR UPDATE` e reconferida 'pendente' dentro da trx (nunca confia só
 * na leitura anterior) — outra varredura concorrente que já tratou o run some do
 * `executeTakeFirst()` e este run é pulado. Ação + `status = 'concluido'` commitam JUNTOS: se
 * `dispatchAction` lançar, a trx inteira desfaz (ação nunca fica pela metade) e o `catch`
 * grava 'falhou' numa SEGUNDA transação — é essa atomicidade, não um guard extra, que garante
 * "criar tarefa cria UMA tarefa mesmo reexecutada" (a activity nunca reprocessa um run que já
 * não esteja 'pendente').
 */
export async function runAutomationSweep(db: Kysely<Database>): Promise<AutomationSweepResult> {
  const organizations = await withScheduler(db, (trx) => trx.selectFrom("organizations").select(["id"]).execute());

  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  for (const org of organizations) {
    const pending = await withTenant(db, { organizationId: org.id }, (trx) =>
      trx
        .selectFrom("automation_runs")
        .select(["id"])
        .where("status", "=", "pendente")
        .orderBy("created_at", "asc")
        .limit(BATCH_SIZE_PER_ORG)
        .execute(),
    );

    for (const { id: runId } of pending) {
      processed += 1;
      try {
        await withTenant(db, { organizationId: org.id }, async (trx) => {
          const locked = await trx
            .selectFrom("automation_runs")
            .select(["id", "rule_id", "entity_type", "entity_id"])
            .where("id", "=", runId)
            .where("status", "=", "pendente")
            .forUpdate()
            .executeTakeFirst();
          if (!locked) return;

          const rule = await trx
            .selectFrom("automation_rules")
            .select(["action_type", "action_payload", "enabled", "deleted_at"])
            .where("id", "=", locked.rule_id)
            .executeTakeFirst();
          if (!rule || !rule.enabled || rule.deleted_at) {
            throw new Error("regra de automação desativada ou excluída desde o enfileiramento");
          }

          await trx
            .updateTable("automation_runs")
            .set({ status: "executando", started_at: new Date().toISOString() })
            .where("id", "=", runId)
            .execute();

          const result = await dispatchAction(
            trx,
            org.id,
            locked.entity_type,
            locked.entity_id,
            rule.action_type,
            rule.action_payload,
          );

          await trx
            .updateTable("automation_runs")
            .set({
              status: "concluido",
              result: JSON.stringify(result),
              finished_at: new Date().toISOString(),
            })
            .where("id", "=", runId)
            .execute();
        });
        succeeded += 1;
      } catch (err) {
        failed += 1;
        const message = err instanceof Error ? err.message : "falha desconhecida na execução da automação";
        await withTenant(db, { organizationId: org.id }, (trx) =>
          trx
            .updateTable("automation_runs")
            .set({
              status: "falhou",
              error: message,
              attempts: sql`attempts + 1`,
              finished_at: new Date().toISOString(),
            })
            .where("id", "=", runId)
            .execute(),
        );
      }
    }
  }

  return { organizationsScanned: organizations.length, processed, succeeded, failed };
}
