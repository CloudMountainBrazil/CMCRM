import { apiGet, apiPost } from "./client.js";

/**
 * Cliente da aba Inteligência (doc 14 §2 Fase 6, escopo 1).
 *
 * ⚠ **Duas naturezas de dado, separadas de propósito na resposta**: `facts` é determinístico —
 * recalculado no banco a cada abertura, custo zero, sempre fresco. `generated` é o cache da
 * chamada de IA, com `cache.staleReason` dizendo POR QUE está velho quando está. A tela precisa
 * dessa distinção para não rotular como "análise de IA" um número que o Postgres contou.
 */

export type AccountHealthSeverity = "saudavel" | "atencao" | "risco" | "critico";
export type RiskSeverity = "critico" | "alto" | "medio" | "baixo";

export interface AccountHealthFactor {
  key: string;
  label: string;
  impact: number;
  severity: AccountHealthSeverity;
}

export interface AccountHealthMetrics {
  openOpportunities: number;
  openOpportunitiesValue: number;
  openOpportunitiesWithoutNextAction: number;
  openOpportunitiesOverdueClose: number;
  openOpportunitiesStale21d: number;
  wonOpportunities12m: number;
  lostOpportunities12m: number;
  contactsTotal: number;
  contactsWithDecisionRole: number;
  contactsHostileWithoutPlan: number;
  daysSinceLastInteraction: number | null;
  registrationIrregular: boolean;
  hasOwner: boolean;
  openTasks: number;
  overdueTasks: number;
  meetings90d: number;
}

export interface AccountRisk {
  key: string;
  label: string;
  detail: string;
  severity: RiskSeverity;
  entity: "company" | "opportunity" | "person";
  entityId: string | null;
  entityLabel: string | null;
}

export interface AccountDigestEntry {
  kind: string;
  label: string;
  occurredAt: string;
  entityId: string | null;
}

export interface AccountWhitespace {
  available: boolean;
  unavailableReason: string | null;
  purchased: Array<{ id: string; name: string }>;
  offered: Array<{ id: string; name: string }>;
  whitespace: Array<{
    id: string;
    name: string;
    category: string | null;
    adoptedByAccounts: number;
  }>;
}

export interface AccountBenchmark {
  peerCount: number;
  criteria: string;
  metrics: Array<{
    key: string;
    label: string;
    /** CMCRM-034 resto: "pipeline_aberto" vem como string já formatada em pt-BR (ex. "R$ 20 mil"); as demais métricas continuam número. */
    accountValue: number | string | null;
    peerMedian: number | string | null;
    direction: "maior_melhor" | "menor_melhor";
  }>;
}

export interface AccountFacts {
  health: {
    score: number;
    severity: AccountHealthSeverity;
    factors: AccountHealthFactor[];
    metrics: AccountHealthMetrics;
  };
  risks: AccountRisk[];
  digest: { since: string | null; isFirstVisit: boolean; entries: AccountDigestEntry[] };
  whitespace: AccountWhitespace;
  benchmark: AccountBenchmark;
  watermarkAt: string | null;
}

export interface AccountGeneratedSections {
  executiveSummary?: string;
  summary?: string;
  sowEstimate?: {
    percent: number;
    potentialAnnual: number;
    currentAnnual: number;
    gap: number;
    rationale: string;
  };
  purchasingPower?: { level: "alto" | "medio" | "baixo"; rationale: string; basedOn: string };
  influenceMap?: Array<{
    name: string;
    role?: string;
    influenceLevel: "alto" | "medio" | "baixo";
    stance?: string;
    evidence: string;
  }>;
  nextBestActions?: Array<{
    title: string;
    why: string;
    actionType: "criar_tarefa";
    suggestedDueInDays: number;
  }>;
  meetingBriefing?: { agenda: string[]; questions: string[]; watchOuts: string[] };
  conversation?: {
    topics: string[];
    objections: string[];
    sentiment: "positivo" | "neutro" | "negativo" | "sem_dado";
    sentimentEvidence: string;
  };
}

export interface AccountIntelligencePanelDto {
  facts: AccountFacts;
  /** Preenchido quando o perfil não recebe o texto da IA desta conta. */
  aiUnavailableReason?: string | null;
  generated: {
    sections: AccountGeneratedSections;
    evidence: string | null;
    confidence: number | null;
    generatedAt: string;
    model: string | null;
    costUsd: number;
  } | null;
  cache: {
    isStale: boolean;
    staleReason: "nunca_gerado" | "evento_novo" | "idade" | null;
    staleLabel: string | null;
    ageHours: number | null;
  };
  run: { id: string; status: string; errorMessage: string | null; createdAt: string } | null;
}

export interface AccountIntelligenceRunDto {
  id: string;
  status: string;
  output: (AccountGeneratedSections & { answer?: string; kind?: string }) | null;
  evidence: string | null;
  confidence: string | null;
  errorMessage: string | null;
  consolidated: boolean;
  createdAt: string;
  finishedAt: string | null;
}

export function getAccountIntelligencePanel(
  companyId: string,
): Promise<AccountIntelligencePanelDto> {
  return apiGet(`/companies/${companyId}/intelligence`);
}

export function generateAccountIntelligence(companyId: string): Promise<{ runId: string }> {
  return apiPost(`/companies/${companyId}/intelligence/generate`, {});
}

export function askAccountIntelligence(
  companyId: string,
  question: string,
): Promise<{ runId: string }> {
  return apiPost(`/companies/${companyId}/intelligence/ask`, { question });
}

export function getAccountIntelligenceRun(
  companyId: string,
  runId: string,
): Promise<AccountIntelligenceRunDto | null> {
  return apiGet(`/companies/${companyId}/intelligence/runs/${runId}`);
}
