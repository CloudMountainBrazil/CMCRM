/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Reaproveita as 4 entidades e a
 * tabela real de cada uma já fechadas em `custom-fields.constants.ts` (onda 1) — mesma regra
 * de recorte, nenhuma automação sobre tarefa/proposta/atividade na v1.
 */
export { CUSTOM_FIELD_ENTITY_TABLE as AUTOMATION_ENTITY_TABLE } from "../custom-fields/custom-fields.constants.js";
export type { CustomFieldEntityType as AutomationEntityType } from "../custom-fields/custom-fields.constants.js";
import { CUSTOM_FIELD_ENTITY_TYPES } from "../custom-fields/custom-fields.constants.js";
export const AUTOMATION_ENTITY_TYPES = CUSTOM_FIELD_ENTITY_TYPES;

export const AUTOMATION_TRIGGER_TYPES = [
  "registro_criado",
  "mudanca_etapa",
  "mudanca_campo",
] as const;
export type AutomationTriggerType = (typeof AUTOMATION_TRIGGER_TYPES)[number];

/**
 * Ações desta onda (2 de 3) — `enviar_email`/`chamar_webhook` são a onda 3 (D-AUTOMACOES,
 * dono 09/11/2026: "NÃO os faça agora"). O `check` do banco (migration 0113) é hoje tão
 * fechado quanto esta lista; abrir os dois exige as duas coisas juntas, numa migration nova.
 */
export const AUTOMATION_ACTION_TYPES = ["criar_tarefa", "notificar", "preencher_campo"] as const;
export type AutomationActionType = (typeof AUTOMATION_ACTION_TYPES)[number];

/**
 * `mudanca_etapa` só existe para `opportunity` — é a única das 4 entidades com `stage_id`/
 * pipeline (migration 0005). Não é um `CHECK` de banco (cruzaria 2 colunas de lista fechada
 * cada) — verificado aqui e aplicado em `AutomationRulesService`.
 */
export function isStageTriggerAllowed(entityType: string): boolean {
  return entityType === "opportunity";
}

export const AUTOMATION_RUN_STATUSES = ["pendente", "executando", "concluido", "falhou"] as const;
export type AutomationRunStatus = (typeof AUTOMATION_RUN_STATUSES)[number];
