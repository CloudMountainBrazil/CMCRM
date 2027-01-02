import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

export const CUSTOM_FIELD_ENTITY_TYPES = ["company", "person", "lead", "opportunity"] as const;
export type CustomFieldEntityType = (typeof CUSTOM_FIELD_ENTITY_TYPES)[number];

export const CUSTOM_FIELD_TYPES = ["text", "number", "date", "boolean", "select"] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export interface CustomFieldOptionDto {
  id: string;
  label: string;
  sortOrder: number;
}

export interface CustomFieldDefinitionDto {
  id: string;
  entityType: CustomFieldEntityType;
  key: string;
  label: string;
  fieldType: CustomFieldType;
  required: boolean;
  showInForm: boolean;
  showInDetail: boolean;
  showInList: boolean;
  showInFilter: boolean;
  sortOrder: number;
  options: CustomFieldOptionDto[];
}

export interface CreateCustomFieldDefinitionPayload {
  entityType: CustomFieldEntityType;
  key: string;
  label: string;
  fieldType: CustomFieldType;
  required?: boolean;
  showInForm?: boolean;
  showInDetail?: boolean;
  showInList?: boolean;
  showInFilter?: boolean;
  sortOrder?: number;
  options?: string[];
}

export interface UpdateCustomFieldDefinitionPayload {
  label?: string;
  required?: boolean;
  showInForm?: boolean;
  showInDetail?: boolean;
  showInList?: boolean;
  showInFilter?: boolean;
  sortOrder?: number;
  options?: string[];
}

/** U-CRMB-22 (CMCRM-050) — `?entityType=` filtra por entidade; sem filtro, lista as 4. */
export function listCustomFieldDefinitions(
  entityType?: CustomFieldEntityType,
): Promise<CustomFieldDefinitionDto[]> {
  const query = entityType ? `?entityType=${entityType}` : "";
  return apiGet(`/custom-field-definitions${query}`);
}

export function createCustomFieldDefinition(
  payload: CreateCustomFieldDefinitionPayload,
  chave?: string,
): Promise<CustomFieldDefinitionDto> {
  return apiPost("/custom-field-definitions", payload, chave);
}

export function updateCustomFieldDefinition(
  id: string,
  payload: UpdateCustomFieldDefinitionPayload,
): Promise<CustomFieldDefinitionDto> {
  return apiPatch(`/custom-field-definitions/${id}`, payload);
}

export function removeCustomFieldDefinition(id: string): Promise<{ ok: true }> {
  return apiDelete(`/custom-field-definitions/${id}`);
}
