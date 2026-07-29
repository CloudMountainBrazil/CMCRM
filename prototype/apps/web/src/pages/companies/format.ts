import { pipeline } from "mock-data";
import type { Company, Opportunity, Stakeholder } from "mock-data";
import type { BadgeVariant } from "design-system";
import { formatDaysAgo } from "../today/format";

/*
 * Data de referência fixa (não `Date.now()`) — mesma convenção de
 * `COMMUNICATIONS_REFERENCE_NOW`/datas de tarefas e reuniões (Fases 6/7):
 * evita flakiness em testes e screenshots.
 */
export const COMPANIES_REFERENCE_NOW = new Date("2026-07-28T17:00:00.000Z");

/** Limiar (dias) usado pela heurística de "Risco" abaixo — decisão local de protótipo (doc 08, decisão 39). */
const STALE_DAYS_THRESHOLD = 5;

export function daysSince(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const diffMs = COMPANIES_REFERENCE_NOW.getTime() - new Date(iso).getTime();
  return Math.max(0, Math.round(diffMs / (24 * 60 * 60 * 1000)));
}

export function formatLastInteraction(iso: string | undefined): string {
  const days = daysSince(iso);
  if (days === undefined) return "—";
  if (days === 0) return "Hoje";
  return formatDaysAgo(days);
}

export function openOpportunitiesFor(companyId: string, opportunities: Opportunity[]): Opportunity[] {
  return opportunities.filter((opportunity) => opportunity.companyId === companyId && opportunity.status === "aberta");
}

export function opportunitiesFor(companyId: string, opportunities: Opportunity[]): Opportunity[] {
  return opportunities.filter((opportunity) => opportunity.companyId === companyId);
}

export function pipelineValueFor(companyId: string, opportunities: Opportunity[]): number {
  return openOpportunitiesFor(companyId, opportunities).reduce((sum, opportunity) => sum + opportunity.value, 0);
}

export type CompanyRiskLevel = "alto" | "atencao" | "baixo" | "none";

/**
 * "Risco" da lista de Empresas — derivado de sinais reais do dataset, não
 * copiado da linha de exemplo do wireframe (`empresas-v1.html`), que é
 * anterior aos fixtures reais da Fase 3 (mesma divergência já registrada na
 * decisão 15 do doc 08 para o Kanban). Doc 08, decisão 39.
 */
export function companyRiskLevel(company: Company, opportunities: Opportunity[]): CompanyRiskLevel {
  const openOpps = openOpportunitiesFor(company.id, opportunities);
  if (openOpps.length === 0) return "none";
  const hasExplicitRisk = openOpps.some((opportunity) => (opportunity.risks?.length ?? 0) > 0);
  const stale = (daysSince(company.lastInteractionAt) ?? Number.POSITIVE_INFINITY) > STALE_DAYS_THRESHOLD;
  if (hasExplicitRisk && stale) return "alto";
  if (hasExplicitRisk || stale) return "atencao";
  return "baixo";
}

export const RISK_LABEL: Record<CompanyRiskLevel, string> = {
  alto: "Alto",
  atencao: "Atenção",
  baixo: "Baixo",
  none: "—",
};

export const RISK_BADGE_VARIANT: Record<CompanyRiskLevel, BadgeVariant> = {
  alto: "danger",
  atencao: "warning",
  baixo: "inactive",
  none: "inactive",
};

export function companyStatusBadge(company: Company): { variant: BadgeVariant; label: string } {
  if (company.type === "inativa") return { variant: "inactive", label: company.relationshipStatus };
  if (company.type === "cliente") return { variant: "success", label: company.relationshipStatus };
  return { variant: "warning", label: company.relationshipStatus };
}

export function segmentLabel(company: Company): string {
  return company.segment ?? company.sector;
}

export function stageName(stageId: string): string {
  return pipeline.stages.find((stage) => stage.id === stageId)?.name ?? stageId;
}

/**
 * Hierarquia com mapa de influência (doc 07 §2.9 item 3) — agrega os
 * `Stakeholder[]` de todas as oportunidades da empresa, dedup por
 * `personId` (mesmo raciocínio pragmático do item 14 do doc 08: não é uma
 * entidade "hierarquia de empresa" própria). Só a Atlas Engenharia tem
 * stakeholders reais no dataset (doc 08, decisão 37) — as demais 11
 * empresas retornam lista vazia.
 */
export function aggregatedStakeholdersFor(companyId: string, opportunities: Opportunity[]): Stakeholder[] {
  const byPersonId = new Map<string, Stakeholder>();
  for (const opportunity of opportunities) {
    if (opportunity.companyId !== companyId) continue;
    for (const stakeholder of opportunity.stakeholders) {
      if (!byPersonId.has(stakeholder.personId)) byPersonId.set(stakeholder.personId, stakeholder);
    }
  }
  return Array.from(byPersonId.values());
}

export interface HierarchyNode {
  stakeholder: Stakeholder;
  children: HierarchyNode[];
}

/** Monta as cadeias de hierarquia (raízes = sem `reportsTo` conhecido na lista agregada) para renderização em colunas. */
export function buildHierarchyChains(stakeholders: Stakeholder[]): HierarchyNode[] {
  const byPersonId = new Map(stakeholders.map((stakeholder) => [stakeholder.personId, stakeholder]));
  function childrenOf(personId: string): HierarchyNode[] {
    return stakeholders
      .filter((stakeholder) => stakeholder.reportsTo === personId)
      .map((stakeholder) => ({ stakeholder, children: childrenOf(stakeholder.personId) }));
  }
  const roots = stakeholders.filter((stakeholder) => !stakeholder.reportsTo || !byPersonId.has(stakeholder.reportsTo));
  return roots.map((stakeholder) => ({ stakeholder, children: childrenOf(stakeholder.personId) }));
}
