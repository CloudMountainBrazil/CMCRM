import type { BadgeVariant } from "design-system";
import type { PipelineStageDto } from "../../api/pipelines.js";
import type { OpportunityListItemDto } from "../../api/opportunities.js";

/**
 * doc 12 Fase 5: reimplementação própria desta função (Fase 3 do Gate F) nunca abreviou
 * valores grandes (`mil`/`M`), diferente do protótipo (`today/format.ts` do protótipo) e da
 * própria versão real já portada para `today/format.ts` de produção na Fase 2 deste plano —
 * mesma lógica agora replicada aqui para o módulo de Oportunidades (Kanban/tabela/360/side
 * panel), que é onde a divergência era mais visível (valores como "R$ 850.000,00" lotando o
 * cartão do Kanban).
 */
export function formatCurrencyBRL(value: number): string {
  if (value >= 1_000_000) {
    return `R$ ${(value / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}M`;
  }
  if (value >= 1_000) {
    return `R$ ${(value / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}mil`;
  }
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** `value` volta como string do backend (tipo `numeric` do Postgres) — nunca formate sem converter primeiro. */
export function opportunityValueNumber(opportunity: Pick<OpportunityListItemDto, "value">): number {
  const parsed = Number(opportunity.value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatCloseDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** `<input type="date">` espera `YYYY-MM-DD" — corta a parte de hora do ISO retornado pelo backend. */
export function isoToDateInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

export function dateInputValueToIso(value: string): string | undefined {
  if (!value.trim()) return undefined;
  return new Date(`${value}T00:00:00.000Z`).toISOString();
}

export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return "—";
  const days = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / (24 * 60 * 60 * 1000)),
  );
  if (days === 0) return "Hoje";
  if (days === 1) return "Ontem";
  return `${days} dias atrás`;
}

export type OpportunityRiskLevel = "alto" | "atencao" | "baixo" | "none";

/**
 * Risco por oportunidade — mesmo raciocínio do protótipo (`risks` + `probability`),
 * agora lido direto dos campos denormalizados do DTO real (`stageType`/`stageKey`), sem
 * precisar cruzar com a lista de `stages` do pipeline para saber o tipo/chave da etapa.
 */
export function opportunityRiskLevel(opportunity: OpportunityListItemDto): OpportunityRiskLevel {
  if (opportunity.stageType !== "aberta" || opportunity.stageKey === "novo-lead") return "none";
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

export function outcomeBadge(
  opportunity: OpportunityListItemDto,
): { variant: BadgeVariant; label: string } | undefined {
  if (opportunity.status === "ganha") return { variant: "success", label: "Ganha" };
  if (opportunity.status === "perdida") return { variant: "danger", label: "Perdida" };
  return undefined;
}

export type MissingRequirementField = "nextAction" | "expectedCloseDate" | "outcomeReason";

export interface MissingRequirement {
  field: MissingRequirementField;
  label: string;
}

/**
 * Campos obrigatórios por etapa (Fase 3, doc 10 §3) — no protótipo era um mapa hardcoded
 * por `stageId` (`STAGE_ENTRY_REQUIREMENTS`); aqui vem do backend real via
 * `PipelineStageDto.requiresNextAction`/`requiresExpectedCloseDate`, então esta função
 * recebe a etapa real de destino em vez de um id fixo. `outcomeReason` é sempre pedido de
 * novo ao mover para uma etapa `perdida` — o contrato real exige o campo no corpo da
 * requisição ("não vier"), não aceita reaproveitar um valor já persistido de uma perda
 * anterior.
 */
export function missingEntryRequirements(
  current: { nextAction: string | null; expectedCloseDate: string | null },
  stage: PipelineStageDto,
): MissingRequirement[] {
  const missing: MissingRequirement[] = [];
  if (stage.requiresNextAction && !current.nextAction)
    missing.push({ field: "nextAction", label: "Próxima ação" });
  if (stage.requiresExpectedCloseDate && !current.expectedCloseDate) {
    missing.push({ field: "expectedCloseDate", label: "Previsão de fechamento" });
  }
  if (stage.type === "perdida") missing.push({ field: "outcomeReason", label: "Motivo da perda" });
  return missing;
}
