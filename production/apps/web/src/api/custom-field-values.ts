import { apiGet, apiPut } from "./client.js";
import type { CustomFieldEntityType } from "./custom-fields.js";

export interface CustomFieldValueDto {
  fieldDefinitionId: string;
  key: string;
  label: string;
  fieldType: string;
  value: string | number | boolean | null;
  definitionDeleted: boolean;
}

/** U-CRMB-22 onda 4. Todos os valores de campo personalizado de um registro. */
export function listCustomFieldValues(
  entityType: CustomFieldEntityType,
  entityId: string,
): Promise<CustomFieldValueDto[]> {
  return apiGet(`/custom-field-values/${entityType}/${entityId}`);
}

/** Grava (ou limpa, com `value: null`) o valor de UM campo personalizado — usado na EDIÇÃO. */
export function setCustomFieldValue(
  entityType: CustomFieldEntityType,
  entityId: string,
  fieldDefinitionId: string,
  value: string | number | boolean | null,
): Promise<{ ok: true }> {
  return apiPut(`/custom-field-values/${entityType}/${entityId}/${fieldDefinitionId}`, { value });
}
