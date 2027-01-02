import type { PipelineFunnelStageDto } from "./analytics.js";
import { apiGet, apiPost, apiPut } from "./client.js";

export interface TodayTrendMetric {
  value: number;
  deltaPct?: number;
  deltaPts?: number;
  /** Direção semântica; `neutro` = sem base de comparação (ver `TodayTrendMetric` na API). */
  trend: "positivo" | "negativo" | "neutro";
  sparkline: number[];
}

export interface TodayMetricsDto {
  /** Funil de conversão (doc 12 §3 Fase 9) escopado às oportunidades do dono, não da org inteira. */
  pipelineOwned: TodayTrendMetric & {
    currency: "BRL";
    valueByCurrency?: Record<string, number>;
    funnel: PipelineFunnelStageDto[];
    ownerUserId?: string | null;
  };
  avgResponseTimeHours: TodayTrendMetric;
  aiRecommendationApprovalRate: TodayTrendMetric;
  stakeholderCoverage: { coveredCount: number; totalCount: number };
  generatedAt: string;
}

export interface TodayRecommendationDto {
  approvalId: string;
  itemId: string;
  title: string;
  reason: string | null;
  agentKey: string | null;
  confidence: number | null;
  actionLabel: string;
  relatedOpportunityId: string | null;
  relatedOpportunityName: string | null;
  relatedLeadId: string | null;
  relatedLeadName: string | null;
  createdAt: string;
}

// ═══════════════════════════════════════════════════════════════════════════════════════════
// Fase 6 do doc 14 (escopo 2) — o agregador. A tela passa a fazer UMA requisição em vez de 7.
// Os endpoints antigos continuam existindo: outras telas e a suíte e2e os usam.
// ═══════════════════════════════════════════════════════════════════════════════════════════

export type MyDayBlock =
  | "pendencias"
  | "contas_sem_dono"
  | "painel_comercial"
  | "briefing"
  | "foco"
  | "metas_pessoais"
  | "agenda"
  | "equipe";

/**
 * Chave de bloco para efeito de RESILIÊNCIA (Fase 1 do doc 19, entregável 5): os mesmos
 * blocos visíveis, mais `preferencias`, que não é um bloco da tela — é a preferência de
 * layout, cujo aviso vai para o topo. Espelha `TodayBlockKey` da API.
 */
export type TodayBlockKey = MyDayBlock | "preferencias";

export interface TodayOverviewDto {
  role: {
    userId: string | null;
    isManager: boolean;
    profileSlug: string | null;
    teamMemberCount: number;
  };
  preferences: { hiddenBlocks: MyDayBlock[] };
  pending: {
    approvals: Array<{
      id: string;
      category: string;
      categoryLabel: string;
      subject: string;
      pendingItems: number;
      totalItems: number;
      deadlineAt: string | null;
      overdue: boolean;
      requiredTierLevel: number | null;
      currentTierLevel: number | null;
      requestedByUserName: string | null;
      /** Preenchido quando o pedido é de quem vê: com quem está a decisão. */
      aguardandoDe?: string | null;
      relatedOpportunityId: string | null;
      createdAt: string;
      items: Array<{ id: string; label: string; status: string }>;
    }>;
    aiRecommendations: TodayRecommendationDto[];
    overdueTasks: Array<{
      id: string;
      title: string;
      dueAt: string | null;
      priority: string;
      companyId: string | null;
    }>;
    overdueClosings: Array<{
      id: string;
      name: string;
      value: number;
      expectedCloseDate: string | null;
      daysOverdue: number;
    }>;
    waitingCommunications: Array<{
      id: string;
      channel: string;
      contactName: string | null;
      lastMessageAt: string | null;
    }>;
    /** LOTE25: CBS/IBS que não fecha numa proposta recebida do CMPCP. */
    cmpcpDivergences?: Array<{
      id: string;
      opportunityId: string;
      opportunityName: string;
      version: number;
      text: string;
    }>;
    pendingOpportunityMessages: Array<{
      id: string;
      opportunityId: string;
      opportunityName: string;
      lastMessageAt: string | null;
      lastMessagePreview: string | null;
    }>;
    ambiguousLeads: Array<{ id: string; contactName: string | null; matches: number }>;
    /**
     * 8º contador da Central de pendências (Obra 1, 16/11/2026). **Ausente** = a pessoa não tem
     * `companies.owner.queue`: a tela mostra 7 contadores. `total` conta todas as contas sem
     * dono; `itens` são as 5 mais recentes; `podeAtribuir` falso = modo leitura (vê, não age).
     */
    contasSemDono?: {
      total: number;
      itens: Array<{ id: string; name: string; createdAt: string; origin: string | null }>;
      podeAtribuir: boolean;
    };
  };
  commercial: TodayMetricsDto & {
    originDistribution: Array<{ key: string; label: string; value: number }>;
    monthTarget: {
      label: string;
      targetValue: number;
      actualValue: number;
      attainmentRatio: number;
      status: string;
      unit: string;
    } | null;
  };
  briefing: {
    lines: string[];
    status: "sem_briefing" | "em_execucao" | "concluido" | "falha";
    generatedAt: string | null;
    runId: string | null;
    errorMessage: string | null;
  };
  focus: {
    opportunities: Array<{
      id: string;
      name: string;
      value: number;
      severity: string;
      why: string[];
      hasNextAction?: boolean;
    }>;
    accountsAtRisk: Array<{
      companyId: string;
      name: string;
      score: number;
      /**
       * Mesma regra de `assessAccountHealth()` (`apps/api/.../account-health.ts`): score >= 80
       * saudável, >= 60 atenção, >= 40 risco, abaixo disso crítico. A cor do indicador na tela
       * usa esta faixa, não o sinal da variação — uma conta pode entrar nesta lista por ter o
       * pior score atual (sem série comparável ainda) com uma leve alta no dia, e o sinal
       * positivo não torna a conta saudável.
       */
      severity: "saudavel" | "atencao" | "risco" | "critico";
      previousScore: number | null;
      delta: number | null;
      capturedOn: string;
      previousCapturedOn: string | null;
      topFactor: string | null;
    }>;
    riskSeriesIncomplete: boolean;
  };
  personalTargets: Array<{
    id: string;
    label: string;
    metricLabel: string;
    unit: string;
    targetValue: number;
    actualValue: number;
    attainmentRatio: number;
    status: string;
    ownerName?: string;
    periodStart?: string;
    periodEnd?: string;
  }>;
  agenda: {
    meetings: Array<{ id: string; title: string; scheduledAt: string; status: string }>;
    calendarEvents: Array<{
      id: string;
      title: string;
      startsAt: string;
      endsAt: string | null;
      allDay: boolean;
    }>;
    tasks: Array<{
      id: string;
      title: string;
      dueAt: string | null;
      status: string;
      priority: string;
    }>;
  };
  team: {
    ranking: Array<{
      userId: string;
      name: string;
      openValue: number;
      wonValue12m: number;
      openCount: number;
    }>;
    interventions: Array<{ userId: string; name: string; reason: string }>;
  } | null;
  /**
   * Blocos que falharam nesta leitura, com a mensagem que a tela mostra DENTRO do bloco.
   * Chave ausente = bloco carregou. A requisição continua sendo uma só (Fase 6 do doc 14); o
   * que mudou é que a falha passou a ser do bloco, não da resposta inteira.
   */
  blockErrors: Partial<Record<TodayBlockKey, string>>;
  generatedAt: string;
}

export function getTodayOverview(): Promise<TodayOverviewDto> {
  return apiGet("/today/overview");
}

export function saveMyDayPreferences(
  hiddenBlocks: MyDayBlock[],
): Promise<{ hiddenBlocks: MyDayBlock[] }> {
  return apiPut("/today/preferences", { hiddenBlocks });
}

export function generateDailyBriefing(): Promise<TodayOverviewDto["briefing"]> {
  return apiPost("/today/briefing", {});
}

// ═══════════════════════════════════════════════════════════════════════════════════════════
// Fase 7 do doc 14 — digest proativo: entrega o MESMO briefing de sempre, adiantado de manhã
// para quem optar, nunca uma segunda análise (índice único de `daily_briefings` garante isso).
// ═══════════════════════════════════════════════════════════════════════════════════════════

export type DigestChannel = "email";

export interface DigestPreferencesDto {
  digestEnabled: boolean;
  digestChannel: DigestChannel | null;
  channelAvailability: Record<DigestChannel, boolean>;
}

export function getDigestPreferences(): Promise<DigestPreferencesDto> {
  return apiGet("/today/digest-preferences");
}

export function saveDigestPreferences(
  digestEnabled: boolean,
  digestChannel: DigestChannel | null,
): Promise<{ digestEnabled: boolean; digestChannel: DigestChannel | null }> {
  return apiPut("/today/digest-preferences", { digestEnabled, digestChannel });
}

export type { PipelineFunnelStageDto };
