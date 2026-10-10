/** Helpers de formatação de Meu Dia (doc 12 §3 Fase 2) — adaptados de `a tela navegável de validação do Gate E/src/pages/today/format.ts`, sem dependência de `mock-data`. */

export { formatCurrencyBRL } from "../../shared/currency.js";
/**
 * doc 21 Fase 2: `formatDeltaPct`/`formatDeltaPts` foram para `shared/number.ts` — as outras
 * quatro telas da faixa passaram a mostrar variação, e o formatador de um componente
 * compartilhado não pode morar na pasta de uma tela. Mesmo remédio que `formatCurrencyBRL`
 * (acima) e `formatPercentFrom*` já receberam. Reexportados para quem já os importava daqui.
 */
export { formatDeltaPct, formatDeltaPts } from "../../shared/number.js";
import { formatEventTime } from "../../shared/datetime.js";

export function formatDaysAgo(days: number): string {
  return days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/** Fase 2 (doc 18 §2 item 4): delega ao helper único de fuso — ver `shared/datetime.ts`. */
export function formatMeetingTime(iso: string): string {
  return formatEventTime(iso);
}

export function formatConfidence(confidence: number | null): string | null {
  if (confidence === null) return null;
  return `${Math.round(confidence * 100)}% de confiança`;
}
