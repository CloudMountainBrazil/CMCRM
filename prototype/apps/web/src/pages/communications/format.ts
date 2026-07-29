import type { Company } from "mock-data";

/*
 * Data de referência fixa (mesma convenção de `pages/today/useTodayData.ts`
 * — não `Date.now()`, evita depender do relógio real em testes e
 * screenshots). As comunicações mais recentes do dataset (Fase 7) foram
 * ajustadas para o dia 28/07/2026, próximas a este horário, seguindo o
 * mesmo raciocínio da correção de datas de reuniões da Fase 6 (doc 08 item
 * 29): a urgência mostrada na fila (minutos atrás, não dias) só funciona se
 * a fixture estiver perto do "agora" do protótipo.
 */
export const COMMUNICATIONS_REFERENCE_NOW = new Date("2026-07-28T14:05:00.000Z");

export function formatRelativeShort(iso: string, now: Date = COMMUNICATIONS_REFERENCE_NOW): string {
  const diffMs = now.getTime() - new Date(iso).getTime();
  const diffMin = Math.round(diffMs / 60_000);
  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `${diffMin} min`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return diffHours === 1 ? "1 h" : `${diffHours} h`;
  const diffDays = Math.round(diffHours / 24);
  if (diffDays === 1) return "ontem";
  return `${diffDays} dias`;
}

export function formatRelativeLong(iso: string, now: Date = COMMUNICATIONS_REFERENCE_NOW): string {
  const short = formatRelativeShort(iso, now);
  return short === "ontem" || short === "agora" ? short : `${short} atrás`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "";
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + second).toUpperCase();
}

export function companyLabel(companies: Company[], companyId: string | undefined): string | undefined {
  return companies.find((company) => company.id === companyId)?.name;
}

export function formatCurrencyBRL(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
}

export function maskPhone(handle: string): string {
  // "+55 11 96543-2210" → "+55 11 9****-2210" (mesmo padrão de mascaramento parcial do wireframe).
  const match = handle.match(/^(\+\d{2}\s?\d{2}\s?\d)(\d{4})(-?\d{4})$/);
  if (!match) return handle;
  return `${match[1]}****${match[3]}`;
}
