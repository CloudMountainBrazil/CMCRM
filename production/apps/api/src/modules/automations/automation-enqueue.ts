import type { Transaction } from "kysely";
import type { Database } from "db";
import { diaNoFuso, evaluateAutomationCondition } from "./automation-condition.js";
import type { AutomationEntityType, AutomationTriggerType } from "./automations.constants.js";

/**
 * 'usuario' (default, omitido) — a mudança partiu de uma ação humana/HTTP normal (os 4
 * `update()`/`CustomFieldValuesService.setValue()`, onda 4, nunca passam `origin`: toda
 * escrita por esses caminhos É humana/HTTP). 'automacao' — reservado para a mudança
 * ESCRITA pela própria ação `preencher_campo` do motor (`infra/temporal/src/automations/
 * actions.ts`, `executePreencherCampo`) — RESSALVA U-CRMB-22-RESSALVAS-GANCHOS (dono
 * 09/11/2026): aquele executor roda num processo SEM acesso a este módulo (`infra/temporal`
 * não depende de `apps/api`) e por isso nunca chama esta função — a conexão do bloqueio de
 * laço abaixo é, para aquele caminho, a PRÓPRIA ausência da chamada (ver docstring de
 * `executePreencherCampo`), não uma invocação com `origin: 'automacao'`. Este valor
 * permanece pronto (e testado, ver `automations.spec.ts`) para o dia em que algum caminho
 * DENTRO de `apps/api` precisar marcar uma escrita como originada de automação.
 */
export type AutomationEnqueueOrigin = "usuario" | "automacao";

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
  /**
   * Revisão de segurança sobre a onda 2 (U-CRMB-22-RESSALVAS-MOTOR, dono 09/11/2026): quem
   * dispara este `enqueue` por causa de uma mudança de campo gravada pelo PRÓPRIO motor
   * (`executePreencherCampo`) DEVE passar `"automacao"` aqui. Omitido/`"usuario"` é o
   * default — nenhum gancho hoje (onda seguinte) passa `"automacao"` ainda, mas a função já
   * nasce com o bloqueio pronto para quando passar.
   */
  origin?: AutomationEnqueueOrigin;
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
 *
 * Bloqueio de LAÇO (ressalva da revisão de segurança, U-CRMB-22-RESSALVAS-MOTOR, dono
 * 09/11/2026, deixado pronto para quando o gancho real entrar na onda seguinte): uma regra
 * "mudança de campo X → preencher campo X" dispararia, pelo próprio `executePreencherCampo`,
 * uma NOVA mudança de campo X — que reentraria aqui e enfileiraria a MESMA regra outra vez,
 * indefinidamente. `triggerType = 'mudanca_campo'` com `origin = 'automacao'` nunca avalia
 * nem enfileira regra nenhuma: a cadeia automação → automação morre no primeiro salto, sem
 * precisar de contador de profundidade.
 */
export async function enqueueAutomationRuns(
  trx: Transaction<Database>,
  organizationId: string,
  params: AutomationEnqueueParams,
): Promise<AutomationEnqueueResult> {
  if (params.triggerType === "mudanca_campo" && params.origin === "automacao") {
    return { evaluated: 0, enqueued: 0 };
  }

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

  // "hoje" é o dia do DISPARO no fuso da empresa, o mesmo para todas as regras dele.
  let hoje: string | undefined;
  if (candidates.some((rule) => rule.condition !== null)) {
    const org = await trx
      .selectFrom("organizations")
      .select("timezone")
      .where("id", "=", organizationId)
      .executeTakeFirstOrThrow();
    hoje = diaNoFuso(new Date(), org.timezone);
  }

  let enqueued = 0;
  for (const rule of candidates) {
    const matches = evaluateAutomationCondition(
      (rule.condition as Parameters<typeof evaluateAutomationCondition>[0]) ?? null,
      params.snapshot,
      hoje,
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

/**
 * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Um `enqueueAutomationRuns` por campo
 * NATIVO que de fato mudou (nunca por campo só reenviado com o mesmo valor) — cada gancho
 * (companies/people/leads/opportunities `update()`) já fez o diff antes de chamar isto.
 * `dedupeTokenBase` identifica O DISPARO (ex. `updated_at` novo da linha); o campo entra no
 * próprio `idempotencyKey` (via `triggerField`), então um `dedupeTokenBase` repetido não
 * mistura o enfileiramento de dois campos diferentes.
 */
export async function enqueueFieldChangeRuns(
  trx: Transaction<Database>,
  organizationId: string,
  entityType: AutomationEntityType,
  entityId: string,
  changedFields: string[],
  snapshot: Record<string, unknown>,
  dedupeTokenBase: string,
): Promise<void> {
  for (const field of changedFields) {
    await enqueueAutomationRuns(trx, organizationId, {
      entityType,
      entityId,
      triggerType: "mudanca_campo",
      triggerField: field,
      snapshot,
      dedupeToken: `${dedupeTokenBase}:${field}`,
      triggerEvent: `${entityType}.field_changed:${field}`,
    });
  }
}
