/**
 * U-CRMB-22 onda 1 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). `ENTITY_TYPES` são as 4
 * entidades que ganham campo personalizado na v1 (tarefas/propostas/atividades ficam de
 * fora, item 4 do desenho em `/tmp/f3-cmcrm1a-a.txt`). `FIELD_TYPES`: seleção de lista é
 * ÚNICA na v1 (decisão do dono, 09/11/2026).
 */
export const CUSTOM_FIELD_ENTITY_TYPES = ["company", "person", "lead", "opportunity"] as const;
export type CustomFieldEntityType = (typeof CUSTOM_FIELD_ENTITY_TYPES)[number];

export const CUSTOM_FIELD_TYPES = ["text", "number", "date", "boolean", "select"] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

/** Tabela real de cada entidade — usada para a checagem de existência do registro-alvo (mesmo padrão de `CompaniesService.assertEconomicGroupInTenant`, nenhuma FK condicional por `entity_type` no banco). */
export const CUSTOM_FIELD_ENTITY_TABLE: Record<
  CustomFieldEntityType,
  "companies" | "people" | "leads" | "opportunities"
> = {
  company: "companies",
  person: "people",
  lead: "leads",
  opportunity: "opportunities",
};

/** `key` é o identificador estável (import CSV, futura API/relatório) — minúsculo, sem espaço, para não colidir com `label` livre nem com nome de coluna real. */
export const CUSTOM_FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

/** Valor de campo personalizado, já coagido ao tipo nativo (não à coluna `value_*`): texto, número, booleano, data ISO ("YYYY-MM-DD") ou label da opção — `null` é "sem valor". */
export type CustomFieldScalarValue = string | number | boolean | null;
