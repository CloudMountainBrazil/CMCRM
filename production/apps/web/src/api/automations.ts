import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";
import type { CustomFieldEntityType } from "./custom-fields.js";

export const AUTOMATION_TRIGGER_TYPES = [
  "registro_criado",
  "mudanca_etapa",
  "mudanca_campo",
  "chegar_data",
] as const;
export type AutomationTriggerType = (typeof AUTOMATION_TRIGGER_TYPES)[number];

/**
 * U-CRMB-22 onda 3 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026): `enviar_email`/`chamar_webhook`
 * são as 2 ações externas desta onda, ao lado das 3 internas das ondas anteriores.
 */
export const AUTOMATION_ACTION_TYPES = [
  "criar_tarefa",
  "notificar",
  "preencher_campo",
  "enviar_email",
  "chamar_webhook",
] as const;
export type AutomationActionType = (typeof AUTOMATION_ACTION_TYPES)[number];

export interface AutomationRuleDto {
  id: string;
  name: string;
  entityType: CustomFieldEntityType;
  triggerType: AutomationTriggerType;
  triggerField: string | null;
  /** Só em "chegar_data": dias em relação à data (negativo = antes). */
  triggerDays?: number | null;
  condition: Record<string, unknown> | null;
  actionType: AutomationActionType;
  /**
   * Formato depende de `actionType` — para `chamar_webhook` nunca traz o segredo, nem
   * cifrado: só `secretConfigured: boolean` (D-AUTOMACOES, dono 09/11/2026 — "a tela mostra
   * 'definido'").
   */
  actionPayload: Record<string, unknown>;
  enabled: boolean;
}

export interface AutomationRunDto {
  id: string;
  entityType: string;
  entityId: string;
  triggerEvent: string;
  status: "pendente" | "executando" | "concluido" | "falhou";
  result: Record<string, unknown> | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface CreateAutomationRulePayload {
  name: string;
  entityType: CustomFieldEntityType;
  triggerType: AutomationTriggerType;
  triggerField?: string;
  triggerDays?: number;
  condition?: Record<string, unknown>;
  actionType: AutomationActionType;
  actionPayload: Record<string, unknown>;
  enabled?: boolean;
}

export interface UpdateAutomationRulePayload {
  name?: string;
  triggerField?: string;
  triggerDays?: number;
  condition?: Record<string, unknown> | null;
  actionPayload?: Record<string, unknown>;
  enabled?: boolean;
}

export function listAutomationRules(
  entityType?: CustomFieldEntityType,
): Promise<AutomationRuleDto[]> {
  const query = entityType ? `?entityType=${entityType}` : "";
  return apiGet(`/automation-rules${query}`);
}

export function listAutomationRuns(ruleId: string): Promise<AutomationRunDto[]> {
  return apiGet(`/automation-rules/${ruleId}/runs`);
}

export function createAutomationRule(
  payload: CreateAutomationRulePayload,
  chave?: string,
): Promise<AutomationRuleDto> {
  return apiPost("/automation-rules", payload, chave);
}

export function updateAutomationRule(
  id: string,
  payload: UpdateAutomationRulePayload,
): Promise<AutomationRuleDto> {
  return apiPatch(`/automation-rules/${id}`, payload);
}

export function removeAutomationRule(id: string): Promise<{ ok: true }> {
  return apiDelete(`/automation-rules/${id}`);
}

export interface AutomationSimulationNode {
  passou: boolean;
  valor?: unknown;
  filhos?: AutomationSimulationNode[];
}

export interface AutomationSimulationDto {
  passou: boolean;
  condicao: AutomationSimulationNode | null;
  pegariaHoje?: number;
  tarefa?: { titulo: string; descricao: string; responsavel: string | null };
}

/** Só leitura: avalia a condição contra um registro, sem executar a ação. */
export function simulateAutomationRule(payload: {
  entityType: CustomFieldEntityType;
  triggerType: AutomationTriggerType;
  entityId?: string;
  triggerField?: string;
  triggerDays?: number;
  condition?: Record<string, unknown>;
  taskTitle?: string;
  taskDescription?: string;
}): Promise<AutomationSimulationDto> {
  return apiPost("/automation-rules/simulate", payload);
}
