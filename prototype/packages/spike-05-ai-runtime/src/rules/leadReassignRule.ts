import { getOpportunitiesForTenant } from "../tools/crm-tools.js";

// Regras determinísticas leves (decisão fechada em 04/08/2026, doc07 §2.19, linha 241): cobrem
// os casos críticos "fora dos 7 agentes de IA" - reatribuição de lead sem contato há X dias,
// alerta de SLA. Deliberadamente NÃO passam pelo AgentRuntime, NÃO chamam nenhum ModelProvider,
// NÃO têm ApprovalGateway - são funções puras, previsíveis e auditáveis por design (a razão da
// decisão: "mantendo-os previsíveis e auditáveis"). Em Gate F, o disparo real seria um Temporal
// Schedule (Spike 4) rodando estas funções periodicamente, nunca um agente "decidindo" rodá-las.
//
// A prova de coexistência (não substituição) está em como os dois mundos se conectam: o
// resultado de `evaluateSlaAlertRule` pode virar o `userMessage` de entrada para um agente de
// qualificação (ex.: "esta oportunidade está em alerta de SLA, sugira uma ação") - a regra decide
// O QUE é crítico, o agente decide COMO agir sobre isso. A regra nunca é substituída pela IA.

export interface ReassignmentCandidate {
  opportunityId: string;
  companyName: string;
  daysSinceLastContact: number;
  thresholdDays: number;
}

export function evaluateLeadReassignRule(organizationId: string, thresholdDays = 14): ReassignmentCandidate[] {
  return getOpportunitiesForTenant(organizationId)
    .filter((o) => o.daysSinceLastContact > thresholdDays)
    .map((o) => ({ opportunityId: o.id, companyName: o.companyName, daysSinceLastContact: o.daysSinceLastContact, thresholdDays }));
}

export interface SlaAlert {
  opportunityId: string;
  companyName: string;
  stage: string;
  daysSinceLastContact: number;
  slaDays: number;
}

export function evaluateSlaAlertRule(organizationId: string, slaDays = 7): SlaAlert[] {
  return getOpportunitiesForTenant(organizationId)
    .filter((o) => o.daysSinceLastContact > slaDays && o.stage !== "fechado")
    .map((o) => ({ opportunityId: o.id, companyName: o.companyName, stage: o.stage, daysSinceLastContact: o.daysSinceLastContact, slaDays }));
}
