import type { Company } from "mock-data";

/**
 * Slugs da Empresa 360 (Fase 8, doc 08 decisão 36) — uma única rota dinâmica
 * (`/app/companies/$companySlug`) cobre as 12 empresas do dataset, em vez de
 * uma rota-stub por empresa. "atlas" continua sendo o slug da Atlas
 * Engenharia (única rota nomeada exigida pelo doc 05 §5); as demais 11
 * ganham slugs derivados do id (sem o prefixo "company-").
 */
const COMPANY_SLUGS: Record<string, string> = {
  "company-atlas-engenharia": "atlas",
  "company-atlas-servicos": "atlas-servicos",
  "company-atlas-datacenters": "atlas-datacenters",
  "company-porto-sul": "porto-sul",
  "company-metrovia": "metrovia",
  "company-orion-telecom": "orion-telecom",
  "company-horizonte-engenharia": "horizonte-engenharia",
  "company-nova-rota": "nova-rota",
  "company-vale-norte": "vale-norte",
  "company-cerrado-logistica": "cerrado-logistica",
  "company-litoral-terminais": "litoral-terminais",
  "company-serra-azul": "serra-azul",
};

export function companyRoute(companyId: string | undefined): string {
  if (!companyId) return "/app/companies";
  const slug = COMPANY_SLUGS[companyId];
  return slug ? `/app/companies/${slug}` : "/app/companies";
}

export function companyIdFromSlug(slug: string | undefined): string | undefined {
  if (!slug) return undefined;
  return Object.entries(COMPANY_SLUGS).find(([, candidateSlug]) => candidateSlug === slug)?.[0];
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

/*
 * Grupos econômicos, Pessoas e Leads (Fase 13, doc 08 item 68): mesmo
 * padrão nomeado de Reuniões (item 50) — o dataset real tem só 1 grupo
 * econômico, 4 pessoas e 2 leads, então uma única rota de detalhe por tipo
 * (a exigida pelo doc 05 §5) basta; os demais registros aparecem só na
 * lista, sem rota-stub própria.
 */
const GROUP_ROUTES: Record<string, string> = {
  "eg-atlas-holding": "/app/groups/atlas-holding",
};

export function groupRoute(groupId: string): string {
  return GROUP_ROUTES[groupId] ?? "/app/groups";
}

const PERSON_ROUTES: Record<string, string> = {
  "person-carlos-mendes": "/app/people/carlos-mendes",
};

export function personRoute(personId: string): string {
  return PERSON_ROUTES[personId] ?? "/app/people";
}

const LEAD_ROUTES: Record<string, string> = {
  "lead-whatsapp-desconhecido": "/app/leads/lead-whatsapp",
};

export function leadRoute(leadId: string): string {
  return LEAD_ROUTES[leadId] ?? "/app/leads";
}

/**
 * Slugs da Oportunidade 360 (Fase 9, mesmo padrão de `COMPANY_SLUGS` acima,
 * decisão 36 do doc 08): uma única rota dinâmica
 * (`/app/opportunities/$opportunitySlug`) cobre as 12 oportunidades do
 * dataset, em vez de uma rota-stub por oportunidade. "atlas-datacenter"
 * continua sendo o slug da Expansão Data Center (única rota nomeada exigida
 * pelo doc 05 §5); as demais 11 ganham slugs derivados do id (sem o
 * prefixo "opp-").
 */
const OPPORTUNITY_SLUGS: Record<string, string> = {
  "opp-expansao-datacenter": "atlas-datacenter",
  "opp-renovacao-cftv": "renovacao-cftv",
  "opp-vale-norte": "vale-norte",
  "opp-porto-sul": "porto-sul",
  "opp-metrovia": "metrovia",
  "opp-nova-rota": "nova-rota",
  "opp-orion-telecom": "orion-telecom",
  "opp-horizonte-engenharia": "horizonte-engenharia",
  "opp-cerrado-logistica": "cerrado-logistica",
  "opp-litoral-terminais": "litoral-terminais",
  "opp-serra-azul": "serra-azul",
  "opp-atlas-servicos-suporte": "atlas-servicos-suporte",
};

export function opportunityRoute(opportunityId: string | undefined): string {
  if (!opportunityId) return "/app/opportunities";
  const slug = OPPORTUNITY_SLUGS[opportunityId];
  return slug ? `/app/opportunities/${slug}` : "/app/opportunities";
}

export function opportunityIdFromSlug(slug: string | undefined): string | undefined {
  if (!slug) return undefined;
  return Object.entries(OPPORTUNITY_SLUGS).find(([, candidateSlug]) => candidateSlug === slug)?.[0];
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
