import { BadRequestException } from "@nestjs/common";
import type { Transaction } from "kysely";
import type { Database } from "db";
import type { CustomFieldEntityType, CustomFieldScalarValue } from "./custom-fields.constants.js";

type CustomFieldRawValueRow = {
  entity_id: string;
  field_definition_id: string;
  value_text: string | null;
  value_number: string | number | null;
  value_date: Date | null;
  value_boolean: boolean | null;
  value_option_id: string | null;
};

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
      // U-CRMB-22-RESSALVAS-GANCHOS item (3) (dono 09/11/2026): `String(rawValue)` sozinho
      // NUNCA falha — um objeto/array (payload malformado, DTO só confere `@IsObject()` no
      // RECORD externo, nunca em cada valor) virava `"[object Object]"`/`"1,2"` gravado como
      // se fosse texto real. Todos os outros `field_type` já recusam objeto/array por
      // construção (`Number`/`ISO_DATE_PATTERN`/enum/lookup de opção falham sozinhos); só
      // texto aceitava QUALQUER coisa — este é o único `typeof` explícito do switch.
      if (typeof rawValue === "object") {
        return {
          error: `valor de texto inválido para '${definition.key}': objeto/array não é aceito`,
        };
      }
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
/**
 * U-CRMB-22-LISTA (dono 09/11/2026, QA F3 sessão final). Coluna de campo personalizado na
 * TABELA de lista das 4 entidades — `show_in_list` já existe desde a onda 1 (tela de admin já
 * grava o flag), só faltava alguém ler. Função PURA (não método de `CustomFieldValuesService`)
 * pelo MESMO motivo de `setManyCustomFieldsOnCreate` acima: `CustomFieldValuesService` já
 * depende de `OpportunitiesService`/`LeadsService` (`assertVisibleToViewer`) — os dois NÃO
 * podem injetar a classe de volta sem fechar um ciclo real. Roda NA TRX que o `list()` de
 * cada entidade já tem aberta (nunca abre a própria), então é só MAIS DUAS consultas na mesma
 * viagem ao banco: todas as definições `show_in_list` ativas da entidade, depois todos os
 * valores para o LOTE inteiro de `entityIds` da página (até 500 linhas, doc 21 Fase 2) — nunca
 * N consultas por linha. Formatação igual à de `CustomFieldValuesService.
 * loadActiveValueLabelsForEntities` (number→String(Number), boolean→Sim/Não, select→label da
 * opção) — duplicada aqui (não reaproveitada direto) porque aquele método varre UMA definição
 * validada por id vinda de fora (API de relatório), este varre TODAS as definições
 * `show_in_list` de uma vez, sem id de entrada para validar.
 *
 * CMCRM-F4-003 (achado da F4): data é a ÚNICA exceção à paridade acima — aqui vira dd/mm/aaaa
 * (`formatDateColumnBR`), como toda outra coluna de data da lista; `loadActiveValueLabelsForEntities`
 * continua em YYYY-MM-DD porque alimenta a dimensão de relatório (`analytics.service.ts`), onde
 * a chave de agrupamento ganha com ordenação lexicográfica = cronológica.
 */
function formatDateColumnBR(value: Date): string {
  // `toISOString` nunca passa pelo fuso do processo — o valor já é a data armazenada
  // (`value_date` é `date`, sem hora), só reordenada para dd/mm/aaaa.
  const [year, month, day] = value.toISOString().slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}
export async function loadCustomFieldListColumns(
  trx: Transaction<Database>,
  entityType: CustomFieldEntityType,
  entityIds: string[],
): Promise<Map<string, Record<string, string>>> {
  const valuesByEntityId = new Map<string, Record<string, string>>();
  if (entityIds.length === 0) return valuesByEntityId;

  const definitions = await trx
    .selectFrom("custom_field_definitions")
    .select(["id", "field_type"])
    .where("entity_type", "=", entityType)
    .where("show_in_list", "=", true)
    .where("deleted_at", "is", null)
    .execute();
  if (definitions.length === 0) return valuesByEntityId;

  const fieldTypeById = new Map(definitions.map((d) => [d.id, d.field_type]));
  const rows: CustomFieldRawValueRow[] = await trx
    .selectFrom("custom_field_values")
    .select([
      "entity_id",
      "field_definition_id",
      "value_text",
      "value_number",
      "value_date",
      "value_boolean",
      "value_option_id",
    ])
    .where("entity_type", "=", entityType)
    .where(
      "field_definition_id",
      "in",
      definitions.map((d) => d.id),
    )
    .where("entity_id", "in", entityIds)
    .execute();

  const optionIds = rows
    .map((row) => row.value_option_id)
    .filter((id): id is string => id !== null);
  const optionLabelById = new Map<string, string>();
  if (optionIds.length > 0) {
    const options = await trx
      .selectFrom("custom_field_options")
      .select(["id", "label"])
      .where("id", "in", optionIds)
      .execute();
    for (const option of options) optionLabelById.set(option.id, option.label);
  }

  for (const row of rows) {
    const fieldType = fieldTypeById.get(row.field_definition_id);
    let label: string | null = null;
    if (fieldType === "text") label = row.value_text;
    else if (fieldType === "number")
      label = row.value_number !== null ? String(Number(row.value_number)) : null;
    else if (fieldType === "date")
      label = row.value_date ? formatDateColumnBR(row.value_date) : null;
    else if (fieldType === "boolean")
      label = row.value_boolean === null ? null : row.value_boolean ? "Sim" : "Não";
    else if (fieldType === "select" && row.value_option_id)
      label = optionLabelById.get(row.value_option_id) ?? null;
    if (label === null) continue;
    const existing = valuesByEntityId.get(row.entity_id) ?? {};
    existing[row.field_definition_id] = label;
    valuesByEntityId.set(row.entity_id, existing);
  }
  return valuesByEntityId;
}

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
