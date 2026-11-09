import type { Transaction } from "kysely";
import type { Database } from "db";
import { evaluateAutomationCondition } from "./automation-condition.js";
import type { AutomationEntityType, AutomationTriggerType } from "./automations.constants.js";

export interface AutomationEnqueueParams {
  entityType: AutomationEntityType;
  entityId: string;
  triggerType: AutomationTriggerType;
  /** Só relevante quando triggerType = 'mudanca_campo' — compara com `automation_rules.trigger_field` de cada regra candidata. */
  triggerField?: string;
  /** Campos nativos + `custom:<field_definition_id>` já resolvidos — ver `automation-condition.ts`. */
  snapshot: Record<string, unknown>;
  /**
   * Token estável do DISPARO (não da chamada) — ex. `opportunity.updatedAt` no instante do
   * evento, ou o id da requisição que originou a mudança. Reexecutar este `enqueue` com o
   * MESMO token é o que torna a chamada idempotente (constrói a mesma `idempotency_key`).
   */
  dedupeToken: string;
  /** Texto livre gravado em `trigger_event` para auditoria — não participa da idempotência. */
  triggerEvent: string;
}

export interface AutomationEnqueueResult {
  evaluated: number;
  enqueued: number;
}

function buildIdempotencyKey(ruleId: string, params: AutomationEnqueueParams): string {
  return [
    ruleId,
    params.entityType,
    params.entityId,
    params.triggerType,
    params.triggerField ?? "",
    params.dedupeToken,
  ].join(":");
}

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Função PURA de enfileirar —
 * roda NA TRANSAÇÃO que o chamador passar (nunca abre a própria `withTenant`), para nascer
 * atômica com a mudança que a disparou. Hoje é chamada só pelos testes desta onda e por
 * `scripts`/specs isolados — o GANCHO real nas 4 entidades (companies/people/leads/
 * opportunities) é a ONDA SEGUINTE (depois do merge das 3 trilhas da F3, conforme o
 * contrato), que vai importar esta função tal como está.
 *
 * Idempotência: `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING` — chamar de novo com o
 * mesmo `dedupeToken` nunca cria um segundo `automation_runs`, mesmo que a condição ainda
 * seja verdadeira.
 */
export async function enqueueAutomationRuns(
  trx: Transaction<Database>,
  organizationId: string,
  params: AutomationEnqueueParams,
): Promise<AutomationEnqueueResult> {
  let query = trx
    .selectFrom("automation_rules")
    .select(["id", "condition", "trigger_field"])
    .where("organization_id", "=", organizationId)
    .where("entity_type", "=", params.entityType)
    .where("trigger_type", "=", params.triggerType)
    .where("enabled", "=", true)
    .where("deleted_at", "is", null);

  if (params.triggerType === "mudanca_campo") {
    query = query.where("trigger_field", "=", params.triggerField ?? "");
  }

  const candidates = await query.execute();

  let enqueued = 0;
  for (const rule of candidates) {
    const matches = evaluateAutomationCondition(
      (rule.condition as Parameters<typeof evaluateAutomationCondition>[0]) ?? null,
      params.snapshot,
    );
    if (!matches) continue;

    const result = await trx
      .insertInto("automation_runs")
      .values({
        organization_id: organizationId,
        rule_id: rule.id,
        entity_type: params.entityType,
        entity_id: params.entityId,
        trigger_event: params.triggerEvent,
        idempotency_key: buildIdempotencyKey(rule.id, params),
        status: "pendente",
      })
      .onConflict((oc) => oc.column("idempotency_key").doNothing())
      .executeTakeFirst();

    if (result.numInsertedOrUpdatedRows && result.numInsertedOrUpdatedRows > BigInt(0)) {
      enqueued += 1;
    }
  }

  return { evaluated: candidates.length, enqueued };
}
