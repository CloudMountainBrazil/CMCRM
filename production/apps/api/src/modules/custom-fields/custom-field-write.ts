import { BadRequestException } from "@nestjs/common";
import type { Transaction } from "kysely";
import type { Database } from "db";
import type { CustomFieldEntityType, CustomFieldScalarValue } from "./custom-fields.constants.js";

export interface CustomFieldDefinitionRow {
  id: string;
  key: string;
  label: string;
  field_type: string;
  required: boolean;
}

export type CustomFieldValueColumns = {
  value_text: string | null;
  value_number: string | null;
  value_date: string | null;
  value_boolean: boolean | null;
  value_option_id: string | null;
};

export const EMPTY_CUSTOM_FIELD_VALUE_COLUMNS: CustomFieldValueColumns = {
  value_text: null,
  value_number: null,
  value_date: null,
  value_boolean: null,
  value_option_id: null,
};

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Extraído de
 * `CustomFieldValuesService` para um módulo SEM import de nenhuma das 4 entidades —
 * `OpportunitiesService`/`LeadsService` não podem depender de `CustomFieldValuesService`
 * (ela já depende das duas, para `assertVisibleToViewer`; injetar de volta seria
 * dependência circular de verdade, não só de arquivo). `CompaniesService`/`PeopleService`
 * não têm esse problema (nenhuma referência de volta), mas usam o MESMO caminho por
 * consistência — um só lugar validando/coagindo valor de campo personalizado no create.
 */
export async function loadActiveCustomFieldDefinitions(
  trx: Transaction<Database>,
  entityType: CustomFieldEntityType,
): Promise<CustomFieldDefinitionRow[]> {
  return trx
    .selectFrom("custom_field_definitions")
    .select(["id", "key", "label", "field_type", "required"])
    .where("entity_type", "=", entityType)
    .where("deleted_at", "is", null)
    .execute();
}

/** Converte o valor cru para a coluna certa, validando pelo `field_type` — mesma disciplina de `custom-field-values.service.ts`. */
export async function coerceCustomFieldValue(
  trx: Transaction<Database>,
  organizationId: string,
  definition: CustomFieldDefinitionRow,
  rawValue: string | number | boolean,
): Promise<CustomFieldValueColumns | { error: string }> {
  switch (definition.field_type) {
    case "text":
      return { ...EMPTY_CUSTOM_FIELD_VALUE_COLUMNS, value_text: String(rawValue) };
    case "number": {
      const parsed = typeof rawValue === "number" ? rawValue : Number(String(rawValue).trim());
      if (!Number.isFinite(parsed)) return { error: `valor numérico inválido: ${rawValue}` };
      return { ...EMPTY_CUSTOM_FIELD_VALUE_COLUMNS, value_number: String(parsed) };
    }
    case "date": {
      const text = String(rawValue).trim();
      if (!ISO_DATE_PATTERN.test(text) || Number.isNaN(Date.parse(text))) {
        return { error: `data inválida (esperado YYYY-MM-DD): ${rawValue}` };
      }
      return { ...EMPTY_CUSTOM_FIELD_VALUE_COLUMNS, value_date: text };
    }
    case "boolean": {
      if (typeof rawValue === "boolean")
        return { ...EMPTY_CUSTOM_FIELD_VALUE_COLUMNS, value_boolean: rawValue };
      const text = String(rawValue).trim().toLowerCase();
      if (["true", "sim", "verdadeiro", "1"].includes(text)) {
        return { ...EMPTY_CUSTOM_FIELD_VALUE_COLUMNS, value_boolean: true };
      }
      if (["false", "não", "nao", "falso", "0"].includes(text)) {
        return { ...EMPTY_CUSTOM_FIELD_VALUE_COLUMNS, value_boolean: false };
      }
      return { error: `valor booleano inválido: ${rawValue}` };
    }
    case "select": {
      const text = String(rawValue).trim();
      const option = await trx
        .selectFrom("custom_field_options")
        .select(["id"])
        .where("organization_id", "=", organizationId)
        .where("field_definition_id", "=", definition.id)
        .where("deleted_at", "is", null)
        .where((eb) => eb(eb.fn("lower", ["label"]), "=", text.toLowerCase()))
        .executeTakeFirst();
      if (!option) return { error: `opção inválida para '${definition.key}': ${rawValue}` };
      return { ...EMPTY_CUSTOM_FIELD_VALUE_COLUMNS, value_option_id: option.id };
    }
    default:
      return { error: `fieldType desconhecido: ${definition.field_type}` };
  }
}

export async function upsertCustomFieldValueRow(
  trx: Transaction<Database>,
  organizationId: string,
  entityType: CustomFieldEntityType,
  entityId: string,
  definitionId: string,
  columns: CustomFieldValueColumns,
): Promise<void> {
  await trx
    .insertInto("custom_field_values")
    .values({
      organization_id: organizationId,
      field_definition_id: definitionId,
      entity_type: entityType,
      entity_id: entityId,
      ...columns,
    })
    .onConflict((oc) =>
      oc.columns(["organization_id", "field_definition_id", "entity_id"]).doUpdateSet({
        value_text: columns.value_text,
        value_number: columns.value_number,
        value_date: columns.value_date,
        value_boolean: columns.value_boolean,
        value_option_id: columns.value_option_id,
        updated_at: new Date().toISOString(),
      }),
    )
    .execute();
}

/**
 * Caminho do formulário de CRIAR das 4 entidades — roda DENTRO da transação que o
 * `create()` já abriu (`trx` recebido, nunca `withTenant` próprio), chamado DEPOIS do
 * insert (precisa do id real), mesmo padrão do import CSV (`setManyFromImport`). Diferente
 * dele: aqui um campo obrigatório AUSENTE do payload é 400 em pt-BR — este é o caminho de
 * UM registro só, decidido por quem está na tela, "sem opinião" não é válido para campo
 * marcado obrigatório.
 */
export async function setManyCustomFieldsOnCreate(
  trx: Transaction<Database>,
  organizationId: string,
  entityType: CustomFieldEntityType,
  entityId: string,
  valuesByDefinitionId: Record<string, CustomFieldScalarValue> | undefined,
): Promise<void> {
  const provided = valuesByDefinitionId ?? {};
  const definitions = await loadActiveCustomFieldDefinitions(trx, entityType);
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));

  for (const definitionId of Object.keys(provided)) {
    if (!byId.has(definitionId)) {
      throw new BadRequestException("campo personalizado não encontrado");
    }
  }

  for (const definition of definitions) {
    const raw = provided[definition.id];
    if (raw === undefined || raw === null || raw === "") {
      if (definition.required) {
        throw new BadRequestException(`campo obrigatório: ${definition.label}`);
      }
      continue;
    }
    const coerced = await coerceCustomFieldValue(trx, organizationId, definition, raw);
    if ("error" in coerced) throw new BadRequestException(coerced.error);
    await upsertCustomFieldValueRow(
      trx,
      organizationId,
      entityType,
      entityId,
      definition.id,
      coerced,
    );
  }
}
