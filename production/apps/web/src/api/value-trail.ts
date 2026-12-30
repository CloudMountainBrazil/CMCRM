import { apiGet } from "./client.js";

/**
 * F4 do doc 16 (D21) — a trilha de valor.
 *
 * O valor da oportunidade é UM só, e toda mudança dele deixa linha aqui: de quanto para quanto,
 * por quem, de que origem e em que etapa do funil aquilo aconteceu. É dessa trilha que sai o KPI
 * de estimativa contra realidade — o motivo pelo qual a decisão foi sobrescrever o valor em vez de
 * manter duas colunas.
 */

export type ValueTrailSource = "vendedor" | "ia" | "pricing" | "proposal";

export interface ValueTrailEntryDto {
  id: string;
  /** Null na primeira linha: "não se sabia" e "valia zero" não são a mesma coisa. */
  previousValue: number | null;
  newValue: number;
  currency: string;
  /** Só quando a mudança trocou a moeda: é a moeda de `previousValue`. */
  previousCurrency?: string | null;
  /** Só em linha de proposta do CMPCP. */
  taxStatus?: "incluido" | "nao_incluido" | "nao_informado" | null;
  source: ValueTrailSource;
  stageName: string | null;
  changedByName: string | null;
  proposalId: string | null;
  demandId: string | null;
  note: string | null;
  occurredAt: string;
}

export interface ValueTrailKpiRowDto {
  chave: string;
  rotulo: string;
  oportunidades: number;
  estimado: number;
  realizado: number;
  /** `realizado / estimado - 1` em pontos percentuais. Null quando o estimado é zero. */
  desvioPercentual: number | null;
}

export interface ValueTrailKpiDto {
  desde: string;
  porEtapa: ValueTrailKpiRowDto[];
  porVendedor: ValueTrailKpiRowDto[];
  /** Zero significa "ainda não há o que comparar" — não uma tabela de zeros. */
  paresMedidos: number;
}

export function listValueTrail(opportunityId: string): Promise<ValueTrailEntryDto[]> {
  return apiGet<ValueTrailEntryDto[]>(`/value-trail/opportunities/${opportunityId}`);
}

export function getValueTrailKpi(days?: number): Promise<ValueTrailKpiDto> {
  const janela = days ? `?days=${days}` : "";
  return apiGet<ValueTrailKpiDto>(`/value-trail/kpi${janela}`);
}
