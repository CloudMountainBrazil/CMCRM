import type { PipelineStageDto } from "../../api/pipelines.js";
import type { OpportunityListItemDto, OpportunityStatus } from "../../api/opportunities.js";
import { formatDateOnly, formatRelativeDays } from "../../shared/datetime.js";

export { formatCurrencyBRL } from "../../shared/currency.js";

/** `value` volta como string do backend (tipo `numeric` do Postgres) — nunca formate sem converter primeiro. */
export function opportunityValueNumber(opportunity: Pick<OpportunityListItemDto, "value">): number {
  const parsed = Number(opportunity.value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * `expected_close_date` é coluna `date` pura no backend (sem hora) — `formatDateOnly`
 * ancora em UTC de propósito (ver `shared/datetime.ts`), não é o mesmo helper usado para
 * `timestamptz` de evento.
 */
export function formatCloseDate(iso: string | null | undefined): string {
  return formatDateOnly(iso);
}

/** `<input type="date">` espera `YYYY-MM-DD" — corta a parte de hora do ISO retornado pelo backend. */
export function isoToDateInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

/**
 * Data de hoje no fuso do navegador, em `YYYY-MM-DD` — padrão do campo "Data de fechamento"
 * ao ganhar (CRM-NEG D1): o diálogo já abre preenchido, a pessoa só corrige se for outro dia.
 */
export function todayDateInputValue(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Valor inicial do campo de data ao abrir o diálogo de mudança de etapa (hoje, só ao ganhar sem data). */
export function initialCloseDateValue(
  iso: string | null | undefined,
  stage: { type: string },
  statusAtual?: string,
): string {
  // Ganhar e perder acontecem hoje, não na data que estava prevista.
  if (stage.type === "ganha" || stage.type === "perdida") return todayDateInputValue();
  const dia = isoToDateInputValue(iso);
  // Reabrir: a data da venda que passou não é previsão.
  const reabrindo = statusAtual === "ganha" || statusAtual === "perdida";
  return reabrindo && dia < todayDateInputValue() ? "" : dia;
}

export function pedeData(stage: { type: string; requiresExpectedCloseDate?: boolean }): boolean {
  return Boolean(stage.requiresExpectedCloseDate) || stage.type !== "aberta";
}

/** Ganho que está acontecendo agora (não é troca entre etapas ganhas): pede a data da venda. */
export function ehGanhoNovo(stage: { type: string }, statusAtual?: string): boolean {
  return stage.type === "ganha" && statusAtual !== "ganha";
}

/** Data de mês anterior ao atual: o servidor exige justificativa e avisa o gestor. */
export function pedeJustificativa(dia: string): boolean {
  return dia !== "" && dia.slice(0, 7) < todayDateInputValue().slice(0, 7);
}

/** A data da venda está pronta para enviar? Não pode ser futura e, se antiga, vem justificada. */
export function dataDaVendaValida(dia: string, justificativa: string): boolean {
  if (dia === "" || dia > todayDateInputValue()) return false;
  return !pedeJustificativa(dia) || justificativa.trim().length >= 5;
}

/**
 * O que a data do diálogo vira no pedido: data da venda no ganho novo, previsão ou fechamento nas
 * demais etapas. `null` = falta preencher.
 */
export function dadosDaData(
  stage: { type: string; requiresExpectedCloseDate?: boolean },
  statusAtual: string | undefined,
  dia: string,
  justificativa = "",
): { expectedCloseDate?: string; effectiveCloseDate?: string; justification?: string } | null {
  if (ehGanhoNovo(stage, statusAtual)) {
    if (!dataDaVendaValida(dia, justificativa)) return null;
    const texto = justificativa.trim();
    return { effectiveCloseDate: dia, ...(texto ? { justification: texto } : {}) };
  }
  if (!pedeData(stage)) return {};
  const iso = dateInputValueToIso(dia);
  return iso ? { expectedCloseDate: iso } : null;
}

export function rotuloDaData(stage: { type: string }, statusAtual?: string): string {
  if (ehGanhoNovo(stage, statusAtual)) return "Data em que a venda foi fechada";
  return stage.type === "aberta" ? "Previsão de fechamento" : "Data de fechamento";
}

/** Aviso, sem bloquear, para ganho ou perda com data depois de hoje. */
export function avisoDeDataFutura(
  stage: { type: string },
  valor: string,
  statusAtual?: string,
): string | null {
  if (stage.type === "aberta" || valor <= todayDateInputValue()) return null;
  if (ehGanhoNovo(stage, statusAtual)) return "A data da venda não pode ser no futuro.";
  return "Atenção: esta data está no futuro. Confira antes de salvar.";
}

export function dateInputValueToIso(value: string): string | undefined {
  if (!value.trim()) return undefined;
  return new Date(`${value}T00:00:00.000Z`).toISOString();
}

/** Fase 2 (doc 18 §2 item 4): idêntica a `companies/format.ts:formatLastInteraction` — consolidada em `shared/datetime.ts`. */
export function formatRelative(iso: string | null | undefined): string {
  return formatRelativeDays(iso);
}

/** Variante do selo local — equivalente a `BadgeVariant` do pacote compartilhado, sem importar de lá. */
export type BadgeVariant = "success" | "warning" | "danger" | "inactive";

export type OpportunityRiskLevel = "alto" | "atencao" | "baixo" | "none";

const NIVEL_DO_RISCO = {
  baixo: "baixo",
  medio: "atencao",
  alto: "alto",
  critico: "alto",
} as const;

/**
 * Selo do cartão, da ficha e da prévia: vem da severidade que o servidor calcula, a MESMA do
 * contador "Em risco" (qualquer alerta conta; críticas e altas em destaque).
 */
export function opportunityRiskLevel(opportunity: OpportunityListItemDto): OpportunityRiskLevel {
  return opportunity.riskSeverity ? NIVEL_DO_RISCO[opportunity.riskSeverity] : "none";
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

/** Rótulo de `opportunities.status` — também usado pelo diff da Trilha de auditoria. */
export const OPPORTUNITY_STATUS_LABEL: Record<OpportunityStatus, string> = {
  aberta: "Aberta",
  ganha: "Ganha",
  perdida: "Perdida",
};

export function outcomeBadge(
  opportunity: OpportunityListItemDto,
): { variant: BadgeVariant; label: string } | undefined {
  if (opportunity.status === "ganha")
    return { variant: "success", label: OPPORTUNITY_STATUS_LABEL.ganha };
  if (opportunity.status === "perdida")
    return { variant: "danger", label: OPPORTUNITY_STATUS_LABEL.perdida };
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
  // CRM-NEG D1: ganhar SEMPRE pede a data de fechamento (o backend exige em `moveStage`);
  // antes só as etapas com `requiresExpectedCloseDate` abriam o formulário e o Kanban
  // devolvia 400 sem campo para preencher.
  if (stage.type === "ganha" || stage.type === "perdida") {
    missing.push({ field: "expectedCloseDate", label: "Data de fechamento" });
  } else if (stage.requiresExpectedCloseDate && !current.expectedCloseDate) {
    missing.push({ field: "expectedCloseDate", label: "Previsão de fechamento" });
  }
  if (stage.type === "perdida") missing.push({ field: "outcomeReason", label: "Motivo da perda" });
  return missing;
}
