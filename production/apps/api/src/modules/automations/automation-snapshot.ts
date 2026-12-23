import type { Transaction } from "kysely";
import type { Database } from "db";
import {
  CUSTOM_FIELD_ENTITY_TABLE,
  type CustomFieldEntityType,
} from "../custom-fields/custom-fields.constants.js";

/**
 * Campos nativos que entram no retrato de cada entidade — fonte única dos ganchos, do gatilho de
 * campo personalizado e do "testar com um registro". A tela de regra oferece exatamente estes.
 */
export const AUTOMATION_NATIVE_FIELDS = {
  company: [
    "name",
    "type",
    "segment",
    "sector",
    "potential",
    "origin",
    "relationship_status",
    "is_strategic",
    "owner_user_id",
    "domain",
    "tax_id",
  ],
  person: ["name", "title", "department", "influence", "decision_role", "owner_user_id", "status"],
  lead: ["contact_name", "origin", "channel_handle", "owner_user_id", "status"],
  // `stage_id`/`status` ficam de fora: só entram no gatilho "mudanca_etapa".
  opportunity: [
    "name",
    "owner_user_id",
    "presales_user_id",
    "origin",
    "currency",
    "probability",
    "deal_type",
    "vertical_id",
    "subvertical_id",
    "value",
  ],
} as const;

/** `null` quando o registro não existe nesta organização (RLS da transação). */
export async function readNativeFields(
  trx: Transaction<Database>,
  entityType: CustomFieldEntityType,
  entityId: string,
): Promise<Record<string, unknown> | null> {
  const row: Record<string, unknown> | undefined = await trx
    .selectFrom(CUSTOM_FIELD_ENTITY_TABLE[entityType])
    .select([...AUTOMATION_NATIVE_FIELDS[entityType]] as never[])
    .where("id", "=", entityId)
    .executeTakeFirst();
  if (!row) return null;
  // `numeric` chega como texto; a condição compara número.
  if (typeof row.value === "string") return { ...row, value: Number(row.value) };
  return row;
}

/**
 * U-CRMB-22 onda 4 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Monta o `snapshot` que os
 * GANCHOS reais (companies/people/leads/opportunities) passam a `enqueueAutomationRuns`:
 * campos nativos (o chamador decide quais — cada entidade tem os seus) + campos
 * personalizados ATIVOS sob a chave `custom:<field_definition_id>`, mesma convenção de
 * `automation-condition.ts`/`report-metrics.ts`. Lido de DENTRO da mesma transação do
 * gancho — nunca de uma leitura separada, que veria um commit diferente (ou não veria a
 * mudança que o próprio gancho acabou de gravar, se chamado antes do upsert).
 *
 * Valor de `select` entra como o ID da opção (não o label) — a condição de automação
 * compara contra o que a definição da regra guardou (`collectCustomFieldConditionIds`
 * valida o ID contra a organização ao salvar), nunca contra texto livre digitado de novo.
 */
export async function buildAutomationSnapshot(
  trx: Transaction<Database>,
  entityType: CustomFieldEntityType,
  entityId: string,
  nativeFields: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const rows = await trx
    .selectFrom("custom_field_definitions")
    .leftJoin("custom_field_values", (join) =>
      join
        .onRef("custom_field_values.field_definition_id", "=", "custom_field_definitions.id")
        .on("custom_field_values.entity_id", "=", entityId),
    )
    .select([
      "custom_field_definitions.id as id",
      "custom_field_definitions.field_type as fieldType",
      "custom_field_values.value_text as valueText",
      "custom_field_values.value_number as valueNumber",
      "custom_field_values.value_date as valueDate",
      "custom_field_values.value_boolean as valueBoolean",
      "custom_field_values.value_option_id as valueOptionId",
    ])
    .where("custom_field_definitions.entity_type", "=", entityType)
    .where("custom_field_definitions.deleted_at", "is", null)
    .execute();

  const snapshot: Record<string, unknown> = { ...nativeFields };
  for (const row of rows) {
    let value: unknown = null;
    if (row.fieldType === "text") value = row.valueText;
    else if (row.fieldType === "number")
      value = row.valueNumber !== null ? Number(row.valueNumber) : null;
    else if (row.fieldType === "date")
      // `date` chega como meia-noite LOCAL do processo: o dia se lê pelos campos locais
      value = row.valueDate ? row.valueDate.toLocaleDateString("en-CA") : null;
    else if (row.fieldType === "boolean") value = row.valueBoolean;
    else if (row.fieldType === "select") value = row.valueOptionId;
    snapshot[`custom:${row.id}`] = value;
  }
  return snapshot;
}

/**
 * Compara dois snapshots de campos NATIVOS (mesmas chaves, antes/depois do `update()`) e
 * devolve só as que mudaram de verdade — nunca dispara `mudanca_campo` para um campo
 * reenviado com o MESMO valor. `JSON.stringify` cobre `tags`/array sem precisar de uma
 * igualdade estrutural própria; `Date` não entra aqui (os ganchos leem os campos nativos
 * crus da coluna, nunca um objeto `Date` já formatado).
 */
export function diffNativeFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): string[] {
  const changed: string[] = [];
  for (const key of Object.keys(after)) {
    const beforeValue = before[key];
    const afterValue = after[key];
    const equal =
      beforeValue === afterValue ||
      (beforeValue !== undefined &&
        afterValue !== undefined &&
        JSON.stringify(beforeValue) === JSON.stringify(afterValue));
    if (!equal) changed.push(key);
  }
  return changed;
}

/**
 * D-AUTOMACOES (dono, 09/11/2026) — "registro arquivado não dispara regra". `opportunity`
 * não tem `archived_at` (migration 0115 só cobriu as 9 tabelas de `ArchivableTable` em
 * `permissions/archive.ts`, `opportunities` fica de fora — o lifecycle dela é
 * `status`/`deleted_at`, migration 0105); "arquivada" para ela, no sentido que importa para
 * automação (registro morto, não deve mais disparar nada), é `deleted_at IS NOT NULL`.
 */
export async function isEntityArchivedForAutomation(
  trx: Transaction<Database>,
  entityType: CustomFieldEntityType,
  entityId: string,
): Promise<boolean> {
  if (entityType === "opportunity") {
    const row = await trx
      .selectFrom("opportunities")
      .select(["deleted_at as deletedAt"])
      .where("id", "=", entityId)
      .executeTakeFirst();
    return row?.deletedAt != null;
  }
  const table = CUSTOM_FIELD_ENTITY_TABLE[entityType];
  const row = await trx
    .selectFrom(table)
    .select(["archived_at as archivedAt"])
    .where("id", "=", entityId)
    .executeTakeFirst();
  return row?.archivedAt != null;
}
