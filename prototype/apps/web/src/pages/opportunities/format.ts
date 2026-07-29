import { pipeline } from "mock-data";
import type { Communication, DecisionRole, Meeting, Opportunity, Stage, Stakeholder } from "mock-data";
import type { BadgeVariant } from "design-system";
import { formatDaysAgo } from "../today/format";
import { stageName } from "../companies/format";

export { stageName };

export const STAKEHOLDER_ROLE_LABEL: Record<DecisionRole, string> = {
  "decisor-economico": "Decisor econômico",
  "decisor-tecnico": "Decisor técnico",
  comprador: "Comprador",
  usuario: "Usuário",
  influenciador: "Influenciador",
  patrocinador: "Patrocinador",
  detrator: "Detrator",
  juridico: "Jurídico",
  financeiro: "Financeiro",
  consultor: "Consultor",
  desconhecido: "Desconhecido",
};

export const STAKEHOLDER_STANCE_LABEL: Record<Stakeholder["stance"], string> = {
  favoravel: "Favorável",
  neutro: "Neutro",
  contrario: "Contrário",
  desconhecido: "Desconhecido",
};

/*
 * Data de referência fixa — mesma convenção de `COMPANIES_REFERENCE_NOW`/
 * `COMMUNICATIONS_REFERENCE_NOW` (Fases 6-8): evita flakiness em testes e
 * screenshots.
 */
export const OPPORTUNITIES_REFERENCE_NOW = new Date("2026-07-28T17:00:00.000Z");

export function stageById(stageId: string): Stage | undefined {
  return pipeline.stages.find((stage) => stage.id === stageId);
}

export function formatCloseDate(iso: string | undefined): string {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00.000Z`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
}

export function daysSinceOpportunity(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const diffMs = OPPORTUNITIES_REFERENCE_NOW.getTime() - new Date(iso).getTime();
  return Math.max(0, Math.round(diffMs / (24 * 60 * 60 * 1000)));
}

export function formatRelative(iso: string | undefined): string {
  const days = daysSinceOpportunity(iso);
  if (days === undefined) return "—";
  if (days === 0) return "Hoje";
  return formatDaysAgo(days);
}

export type OpportunityRiskLevel = "alto" | "atencao" | "baixo" | "none";

/**
 * "Risco" por oportunidade — derivado de sinais reais do dataset (`risks` +
 * `probability`), não copiado da linha de exemplo do wireframe
 * (`oportunidades-v1.html`), anterior aos fixtures reais da Fase 3 — mesma
 * divergência já registrada nos itens 15/39 do doc 08 (Kanban da Fase 2 e
 * lista de Empresas da Fase 8). Doc 08, Fase 9, decisão nova.
 *
 * Etapas fechadas (Ganha/Perdida) e "Novo Lead" (cedo demais para avaliar
 * risco) não têm risco atribuído. Caso contrário: sem `risks` registrados =
 * baixo; com `risks` e probabilidade sugerida abaixo de 50% = alto; com
 * `risks` e probabilidade igual ou acima de 50% = atenção (risco sinalizado,
 * mas negócio já avançado no funil).
 */
export function opportunityRiskLevel(opportunity: Opportunity, stage: Stage | undefined): OpportunityRiskLevel {
  if (!stage || stage.type !== "aberta" || stage.id === "novo-lead") return "none";
  const hasRisks = (opportunity.risks?.length ?? 0) > 0;
  if (!hasRisks) return "baixo";
  return (opportunity.probability ?? 0) < 50 ? "alto" : "atencao";
}

export const OPPORTUNITY_RISK_LABEL: Record<OpportunityRiskLevel, string> = {
  alto: "Alto",
  atencao: "Atenção",
  baixo: "Baixo",
  none: "—",
};

export const OPPORTUNITY_RISK_BADGE_VARIANT: Record<OpportunityRiskLevel, BadgeVariant> = {
  alto: "danger",
  atencao: "warning",
  baixo: "inactive",
  none: "inactive",
};

export function outcomeBadge(opportunity: Opportunity): { variant: BadgeVariant; label: string } | undefined {
  if (opportunity.status === "ganha") return { variant: "success", label: "Ganha" };
  if (opportunity.status === "perdida") return { variant: "danger", label: "Perdida" };
  return undefined;
}

/**
 * Campos exigidos para uma oportunidade entrar numa etapa — proxy concreto
 * do critério de entrada textual da etapa (`Stage.entryCriteria`), usado
 * para demonstrar o estado obrigatório "validação" (doc 05 §13) ao mover um
 * cartão do Kanban. Só a etapa Negociação exige campos hoje: seu critério de
 * entrada ("Cliente iniciou discussão de termos", doc 01 §7.9) só é
 * verificável no dataset de protótipo através de `nextAction` (a conversa
 * está de fato em andamento) e `expectedCloseDate` (já há uma previsão de
 * fechamento a negociar) — os dois campos reais mais próximos do critério.
 * Decisão local de protótipo (doc 08, Fase 9), mesmo raciocínio de
 * `companyRiskLevel`/decisão 39.
 */
const STAGE_ENTRY_REQUIREMENTS: Record<string, Array<{ field: "nextAction" | "expectedCloseDate"; label: string }>> = {
  negociacao: [
    { field: "nextAction", label: "Próxima ação" },
    { field: "expectedCloseDate", label: "Previsão de fechamento" },
  ],
};

export interface MissingRequirement {
  field: "nextAction" | "expectedCloseDate";
  label: string;
}

export function missingEntryRequirements(opportunity: Opportunity, targetStageId: string): MissingRequirement[] {
  const requirements = STAGE_ENTRY_REQUIREMENTS[targetStageId] ?? [];
  return requirements.filter((requirement) => !opportunity[requirement.field]);
}

export interface OpportunityTimelineItem {
  date: string;
  text: string;
}

/** Linha do tempo real (comunicações + reuniões vinculadas) — mesmo padrão de `activityItems` em `pages/companies/CompanyDetailPage.tsx`. */
export function opportunityTimelineFor(opportunityId: string, communications: Communication[], meetings: Meeting[]): OpportunityTimelineItem[] {
  const items: OpportunityTimelineItem[] = [
    ...communications
      .filter((communication) => communication.relatedOpportunityId === opportunityId)
      .map((communication) => ({
        date: communication.receivedAt,
        text:
          communication.direction === "inbound"
            ? `${communication.channel === "email" ? "E-mail" : "WhatsApp"} recebido de ${communication.fromLabel}`
            : `${communication.channel === "email" ? "E-mail" : "WhatsApp"} enviado — ${communication.subject ?? communication.preview}`,
      })),
    ...meetings
      .filter((meeting) => meeting.opportunityId === opportunityId)
      .map((meeting) => ({
        date: meeting.scheduledAt,
        text: `Reunião: ${meeting.title}${meeting.status === "processada" ? " — processada" : ""}`,
      })),
  ];
  return items.sort((a, b) => b.date.localeCompare(a.date));
}
