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
  /** Onda 3, ressalva da revisão de segurança (U-CRMB-22-RESSALVAS-WEBHOOK, dono 09/11/2026) — ver `RATE_LIMITED_ACTION_TYPES` abaixo. */
  deferred: number;
}

/** Teto por organização por disparo do sweep — mesmo raciocínio de paginação de qualquer varredura periódica deste produto: nunca processar uma fila ilimitada numa única activity. */
const BATCH_SIZE_PER_ORG = 50;

/**
 * Onda 3 (D-AUTOMACOES, dono 09/11/2026) — ver `automations.constants.ts`. Ressalva da
 * revisão de segurança (U-CRMB-22-RESSALVAS-WEBHOOK, dono 09/11/2026): o MESMO teto por
 * organização por minuto vale para as 2 ações EXTERNAS (`chamar_webhook` E `enviar_email`),
 * contado SEPARADAMENTE por `action_type` — uma regra de e-mail mal configurada não deve
 * roubar cota de uma regra de webhook da mesma organização, e vice-versa.
 */
export const ACTION_RUNS_PER_ORG_PER_MINUTE = 30;
export const ACTION_RATE_WINDOW_MS = 60_000;
const RATE_LIMITED_ACTION_TYPES = new Set(["chamar_webhook", "enviar_email"]);

/**
 * Onda 3, ressalva (a) — conta por EXECUÇÃO EFETIVA (`started_at` dentro da janela), nunca
 * por `created_at` do run: `created_at` é o instante do ENFILEIRAMENTO (pode ter 40 runs
 * criados no mesmo segundo por uma condição que bate toda hora, sem nenhum deles ter
 * realmente tentado se comunicar com o destino ainda) — contar por ele faria o teto disparar
 * sobre enfileiramento, não sobre tráfego real de saída. `started_at` só é gravado quando o
 * sweep de fato tira o run de 'pendente' para processar (ver `runAutomationSweep` abaixo),
 * então é o proxy real de "quantas vezes este action_type efetivamente rodou nesta janela".
 * Contra o ledger real (`automation_runs` join `automation_rules`), nunca em memória: o sweep
 * pode correr em mais de uma réplica do worker do Temporal, e um contador em memória por
 * processo divide o teto silenciosamente entre réplicas (mesma ressalva documentada em
 * `RateLimitBucketStore`, apps/api). `trx` já está `withTenant` desta organização — RLS
 * sozinha restringe as duas tabelas a ela, sem precisar repetir `organization_id` no `where`.
 */
async function countRecentExecutedActionRuns(
  trx: Transaction<Database>,
  actionType: string,
): Promise<number> {
  const windowStart = new Date(Date.now() - ACTION_RATE_WINDOW_MS);
  const row = await trx
    .selectFrom("automation_runs as ar")
    .innerJoin("automation_rules as rl", "rl.id", "ar.rule_id")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("rl.action_type", "=", actionType)
    .where("ar.started_at", "is not", null)
    .where("ar.started_at", ">=", windowStart)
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
      return executeCriarTarefa(
        trx,
        organizationId,
        entityType,
        entityId,
        actionPayload as CriarTarefaPayload,
      );
    case "notificar":
      return executeNotificar(trx, organizationId, actionPayload as NotificarPayload);
    case "preencher_campo":
      return executePreencherCampo(
        trx,
        organizationId,
        entityType,
        entityId,
        actionPayload as PreencherCampoPayload,
      );
    case "enviar_email":
      return executeEnviarEmail(trx, actionPayload as EnviarEmailPayload);
    case "chamar_webhook":
      return executeChamarWebhook(
        organizationId,
        entityType,
        entityId,
        ruleId,
        actionPayload as ChamarWebhookPayload,
      );
    default:
      throw new Error(
        `action_type desconhecido ou ainda não implementado nesta onda: ${actionType}`,
      );
  }
}

/** Única leitura entre organizações das automações: só `organizations.id` (também da de data). */
export const listarOrganizacoes = (db: Kysely<Database>) =>
  withScheduler(db, (trx) => trx.selectFrom("organizations").select(["id"]).execute());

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
 *
 * Onda 3, ressalva (b) da revisão de segurança (U-CRMB-22-RESSALVAS-WEBHOOK, dono 09/11/2026):
 * `chamar_webhook`/`enviar_email` que estouram o teto por organização por minuto NÃO viram
 * 'falhou' — o run fica 'pendente' (nunca sai de lá: `started_at` não é gravado), só ganha
 * `defer_reason` com o motivo, e é reconsiderado no PRÓXIMO ciclo do sweep (mesma consulta
 * `where status = 'pendente'`). Antes desta correção, o run acima do teto era marcado
 * 'falhou' igual a um erro real — "adiado por tráfego" e "quebrado" eram o mesmo status, e a
 * notificação/ação nunca mais era tentada (sem retry automático de 'falhou').
 */
export async function runAutomationSweep(db: Kysely<Database>): Promise<AutomationSweepResult> {
  const organizations = await listarOrganizacoes(db);

  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let deferred = 0;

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
      let deferredThisRun = false;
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

          if (RATE_LIMITED_ACTION_TYPES.has(rule.action_type)) {
            const recent = await countRecentExecutedActionRuns(trx, rule.action_type);
            if (recent >= ACTION_RUNS_PER_ORG_PER_MINUTE) {
              deferredThisRun = true;
              await trx
                .updateTable("automation_runs")
                .set({
                  defer_reason: `limite de ${ACTION_RUNS_PER_ORG_PER_MINUTE} execuções de '${rule.action_type}' por organização por minuto excedido — adiado para o próximo ciclo do sweep`,
                })
                .where("id", "=", runId)
                .execute();
              return;
            }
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
        if (deferredThisRun) {
          deferred += 1;
        } else {
          succeeded += 1;
        }
      } catch (err) {
        failed += 1;
        const message =
          err instanceof Error ? err.message : "falha desconhecida na execução da automação";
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

  return { organizationsScanned: organizations.length, processed, succeeded, failed, deferred };
}
