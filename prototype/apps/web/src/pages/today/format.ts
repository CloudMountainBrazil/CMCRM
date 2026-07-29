import type { Company } from "mock-data";

/** Rotas com stub dedicado por empresa (Fase 4/5) — as demais caem em `/app/companies` (lista). */
const COMPANY_ROUTES: Record<string, string> = {
  "company-atlas-engenharia": "/app/companies/atlas",
};

export function companyRoute(companyId: string | undefined): string {
  if (!companyId) return "/app/companies";
  return COMPANY_ROUTES[companyId] ?? "/app/companies";
}

const COMMUNICATION_ROUTES: Record<string, string> = {
  "comm-carlos-revisao": "/app/communications/email-atlas",
};

export function communicationRoute(communicationId: string | undefined): string {
  if (!communicationId) return "/app/communications";
  return COMMUNICATION_ROUTES[communicationId] ?? "/app/communications";
}

const MEETING_ROUTES: Record<string, string> = {
  "meeting-atlas-revisao-proposta": "/app/meetings/atlas",
};

export function meetingRoute(meetingId: string): string {
  return MEETING_ROUTES[meetingId] ?? "/app/meetings";
}

const OPPORTUNITY_ROUTES: Record<string, string> = {
  "opp-expansao-datacenter": "/app/opportunities/atlas-datacenter",
};

export function opportunityRoute(opportunityId: string | undefined): string {
  if (!opportunityId) return "/app/opportunities";
  return OPPORTUNITY_ROUTES[opportunityId] ?? "/app/opportunities";
}

export function companyName(companies: Company[], companyId: string | undefined): string | undefined {
  return companies.find((company) => company.id === companyId)?.name;
}

export function companyInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "";
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + second).toUpperCase();
}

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
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
}
