import { sql, type Kysely, type Transaction } from "kysely";
import { withScheduler, withTenant, type Database } from "db";
import {
  executeCriarTarefa,
  executeNotificar,
  executePreencherCampo,
  executeEnviarEmail,
  executeChamarWebhook,
  type CriarTarefaPayload,
  type NotificarPayload,
  type PreencherCampoPayload,
  type EnviarEmailPayload,
  type ChamarWebhookPayload,
} from "./actions.js";

export interface AutomationSweepResult {
  organizationsScanned: number;
  processed: number;
  succeeded: number;
  failed: number;
}

/** Teto por organização por disparo do sweep — mesmo raciocínio de paginação de qualquer varredura periódica deste produto: nunca processar uma fila ilimitada numa única activity. */
const BATCH_SIZE_PER_ORG = 50;

/** Onda 3 (D-AUTOMACOES, dono 09/11/2026) — ver `automations.constants.ts`. */
export const WEBHOOK_RUNS_PER_ORG_PER_MINUTE = 30;
export const WEBHOOK_RATE_WINDOW_MS = 60_000;

/**
 * Onda 3 — teto de `chamar_webhook` por ORGANIZAÇÃO por minuto, contado contra o ledger real
 * (`automation_runs` join `automation_rules`), nunca em memória: o sweep pode correr em mais
 * de uma réplica do worker do Temporal, e um contador em memória por processo divide o teto
 * silenciosamente entre réplicas (mesma ressalva documentada em `RateLimitBucketStore`,
 * apps/api). `trx` já está `withTenant` desta organização — RLS sozinha restringe as duas
 * tabelas a ela, sem precisar repetir `organization_id` no `where`.
 */
async function countRecentWebhookRuns(trx: Transaction<Database>): Promise<number> {
  const windowStart = new Date(Date.now() - WEBHOOK_RATE_WINDOW_MS);
  const row = await trx
    .selectFrom("automation_runs as ar")
    .innerJoin("automation_rules as rl", "rl.id", "ar.rule_id")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("rl.action_type", "=", "chamar_webhook")
    .where("ar.created_at", ">=", windowStart)
    .executeTakeFirst();
  return row ? Number(row.count) : 0;
}

async function dispatchAction(
  trx: Transaction<Database>,
  organizationId: string,
  entityType: string,
  entityId: string,
  ruleId: string,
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
    case "enviar_email":
      return executeEnviarEmail(trx, actionPayload as EnviarEmailPayload);
    case "chamar_webhook": {
      const recent = await countRecentWebhookRuns(trx);
      if (recent >= WEBHOOK_RUNS_PER_ORG_PER_MINUTE) {
        throw new Error(
          `limite de ${WEBHOOK_RUNS_PER_ORG_PER_MINUTE} chamadas de webhook por organização por minuto excedido`,
        );
      }
      return executeChamarWebhook(
        organizationId,
        entityType,
        entityId,
        ruleId,
        actionPayload as ChamarWebhookPayload,
      );
    }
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
 * não esteja 'pendente'). Onda 3: `chamar_webhook` que estoura o teto por organização lança
 * DENTRO da mesma trx, antes de qualquer chamada de rede — o run cai no mesmo caminho 'falhou'
 * com o motivo do teto, sem precisar de um terceiro status.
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
            locked.rule_id,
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
