/** Helpers de formatação de Meu Dia (doc 12 §3 Fase 2) — adaptados de `prototype/apps/web/src/pages/today/format.ts`, sem dependência de `mock-data`. */

export { formatCurrencyBRL } from "../../shared/currency.js";
import { formatEventTime } from "../../shared/datetime.js";

export function formatDeltaPct(deltaPct: number): string {
  return deltaPct >= 0 ? `▲ ${deltaPct}%` : `▼ ${Math.abs(deltaPct)}%`;
}

export function formatDeltaPts(deltaPts: number): string {
  return deltaPts >= 0 ? `▲ ${deltaPts} pts` : `▼ ${Math.abs(deltaPts)} pts`;
}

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
