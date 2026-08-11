/** Helpers de formatação de Meu Dia (doc 12 §3 Fase 2) — adaptados de `prototype/apps/web/src/pages/today/format.ts`, sem dependência de `mock-data`. */

export function formatCurrencyBRL(value: number): string {
  if (value >= 1_000_000) {
    return `R$ ${(value / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}M`;
  }
  if (value >= 1_000) {
    return `R$ ${(value / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}mil`;
  }
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatDeltaPct(deltaPct: number): string {
  return deltaPct >= 0 ? `▲ ${deltaPct}%` : `▼ ${Math.abs(deltaPct)}%`;
}

export function formatDeltaPts(deltaPts: number): string {
  return deltaPts >= 0 ? `▲ ${deltaPts} pts` : `▼ ${Math.abs(deltaPts)} pts`;
}

export function formatDaysAgo(days: number): string {
  return days === 1 ? "há 1 dia" : `há ${days} dias`;
}

export function formatMeetingTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
}

export function formatConfidence(confidence: number | null): string | null {
  if (confidence === null) return null;
  return `${Math.round(confidence * 100)}% de confiança`;
}
