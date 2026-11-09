import { BadRequestException } from "@nestjs/common";
import type { Transaction } from "kysely";
import type { Database } from "db";
import { coerceCustomFieldValue, type CustomFieldValueColumns } from "./custom-field-write.js";
import type { CustomFieldEntityType } from "./custom-fields.constants.js";

function pickValueColumn(coerced: CustomFieldValueColumns):
  | { column: "value_text" | "value_number" | "value_date" | "value_option_id"; value: string }
  | {
      column: "value_boolean";
      value: boolean;
    } {
  if (coerced.value_text !== null) return { column: "value_text", value: coerced.value_text };
  if (coerced.value_number !== null) return { column: "value_number", value: coerced.value_number };
  if (coerced.value_date !== null) return { column: "value_date", value: coerced.value_date };
  if (coerced.value_boolean !== null)
    return { column: "value_boolean", value: coerced.value_boolean };
  return { column: "value_option_id", value: coerced.value_option_id as string };
}

/**
 * U-CRMB-22 onda 4 (FILTRO DE LISTA por campo personalizado, dono 09/11/2026). Parametrizado
 * — `customFieldId` é SEMPRE validado contra `custom_field_definitions` desta organização E
 * desta `entityType` (RLS de `trx`/`withTenant` já restringe a query por tenant; o filtro
 * extra de `entity_type` recusa um id válido na organização mas de OUTRA entidade), nunca
 * usado direto numa coluna/identificador — definição de outra organização nunca aparece
 * aqui (RLS), e dá 400, não lista vazia (que pareceria "sem resultado" em vez de "pedido
 * inválido").
 *
 * Devolve a lista de `entity_id` que casam — o `list()` de cada entidade aplica
 * `.where(coluna_id, "in", ids)` (ou `where(sql\`false\`)` quando vier vazia, nunca `IN ()`,
 * sintaxe inválida no Postgres).
 */
export async function resolveCustomFieldListFilterIds(
  trx: Transaction<Database>,
  organizationId: string,
  entityType: CustomFieldEntityType,
  customFieldId: string,
  rawValue: string,
): Promise<string[]> {
  const definition = await trx
    .selectFrom("custom_field_definitions")
    .select(["id", "key", "label", "field_type", "required"])
    .where("id", "=", customFieldId)
    .where("entity_type", "=", entityType)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  if (!definition) {
    throw new BadRequestException("campo personalizado inválido para esta organização/entidade");
  }

  const coerced = await coerceCustomFieldValue(trx, organizationId, definition, rawValue);
  if ("error" in coerced) throw new BadRequestException(coerced.error);
  const picked = pickValueColumn(coerced);

  const rows = await trx
    .selectFrom("custom_field_values")
    .select(["entity_id"])
    .where("field_definition_id", "=", customFieldId)
    .where("entity_type", "=", entityType)
    .where(picked.column, "=", picked.value as never)
    .execute();
  return rows.map((row) => row.entity_id);
}
