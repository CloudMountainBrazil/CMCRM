import { apiGet, apiPost } from "./client.js";
import type { TrendDirection } from "./trends.js";

export type AiUsageGroupBy = "user" | "agent" | "task" | "trigger" | "provider";

/**
 * Uma linha do consumo do ciclo, num recorte.
 *
 * **Os dois pares de números não se somam, e é por isso que são dois.** `billed*` é o que o
 * CMSaaS faturou (a fatura, ja com markup); `local*` e o que esta instalacao registrou em
 * `ai_runs`. Enquanto as execucoes do CMCRM nao forem roteadas pelo CMSaaS, as duas medidas
 * cobrem populacoes diferentes; quando forem, a mesma execucao vai existir dos dois lados e
 * somar viraria contagem dupla. Dinheiro existe so do lado faturado.
 */
export interface AiUsageRowDto {
  key: string | null;
  /** Ja resolvido para leitura — nome da pessoa, ou "Automático (sem pessoa)". */
  label: string;
  billedCostUsd: number | null;
  billedCalls: number | null;
  billedInputTokens: number | null;
  billedOutputTokens: number | null;
  localRuns: number | null;
  localInputTokens: number | null;
  localOutputTokens: number | null;
}

export interface AiUsageDto {
  groupBy: AiUsageGroupBy;
  cycleStart: string | null;
  cycleEnd: string | null;
  cycleSource: "cmsaas" | "heartbeat" | "mes-corrente";
  /** `null` = a origem nao respondeu. A tela diz isso; nunca mostra zero no lugar. */
  totalBilledCostUsd: number | null;
  totalBilledCalls: number | null;
  totalLocalRuns: number;
  rows: AiUsageRowDto[];
  /**
   * doc 21 Fase 2 — variação do valor faturado contra o ciclo ANTERIOR já fechado, e o
   * acumulado do ciclo corrente dia a dia. Mesma fonte e mesma unidade nas duas pontas (dólar
   * já com markup, ciclo a ciclo) — nada é cruzado com o orçamento nem com execuções locais.
   * `null` quando o CMSaaS não respondeu; `sparkline` vazia quando só a série falhou.
   */
  billedTrend: {
    value: number | null;
    previous: number | null;
    previousCycleStart: string | null;
    previousCycleEnd: string | null;
    deltaPct?: number;
    trend: TrendDirection;
    sparkline: number[];
  } | null;
  cmsaasAvailable: boolean;
  cmsaasError: string | null;
  notes: string[];
}

/** Card de billing de IA. Nao ha custo bruto nem margem aqui: eles ficam no CMSaaS. */
export interface AiBillingCardDto {
  /** Chave do período do orçamento: `AAAA-MM-DD` do início do ciclo de cobrança, ou `AAAA-MM` (mês civil, fallback sem ciclo). */
  monthKey: string;
  /** `ciclo` = recorte pelo ciclo de cobrança do CMSaaS; `mes-civil` = fallback declarado (sem ciclo recebido). */
  periodSource: "ciclo" | "mes-civil";
  /** Início (ISO) do período somado. */
  periodStart: string;
  platformBilled: {
    billedCostUsd: number | null;
    callCount: number | null;
    cycleStart: string | null;
    nextDueDate: string | null;
    billingDueDay: number | null;
  };
  ownKeyEstimated: {
    totalCostUsd: number;
    agentCostUsd: number;
    systemCostUsd: number;
    runCount: number;
    fallbackPricedCostUsd: number;
  };
  /** Execuções que passaram pelo CMSaaS: já estão em `platformBilled`, não entram no total. */
  viaPlatformProxy: {
    runCount: number;
    costUsd: number;
  };
  totalCostUsd: number;
  budget: {
    monthlyBudgetUsd: number;
    currentMonthUsageUsd: number;
    usedPercent: number | null;
    /**
     * doc 21 Fase 2 — variação do CONSUMO do mês, apurada da mesma forma dos dois lados
     * (`comparableCurrentUsd` é a soma de `ai_runs` do mês, não o acumulador da organização).
     * `null` quando não há mês anterior com execução: sem base, sem variação.
     */
    usageTrend: {
      previousMonthKey: string;
      previousMonthUsageUsd: number;
      comparableCurrentUsd: number;
      deltaPct?: number;
      trend: TrendDirection;
    } | null;
  };
  breakdown: Array<{
    provider: string | null;
    model: string | null;
    pricingSource: string | null;
    runCount: number;
    costUsd: number;
    tokensInput: number;
    tokensOutput: number;
    tokensCachedInput: number;
  }>;
  notes: string[];
}

export interface AiGovernanceStatusDto {
  plan_name: string | null;
  license_status: string | null;
  // Fase 14 (doc 10 §3): forma real confirmada contra o CMSaaS ao vivo (`saasmanager-01`,
  // inst_bed57121b7635e0c) — a forma assumida na Fase 12 (`cycle_end`/`markup_percent_at_close`/
  // `real_cost_usd`/`billed_cost_usd`/`call_count`/`status`) nunca bateu com o contrato real do
  // CMSaaS, só não tinha sido pega porque os testes daquela fase não chegaram a exercitar um
  // ciclo com chamada real feita (`billing_cycle` só existia como `null`/vazio até aqui).
  //
  // `markup_percent` SAIU do payload (doc 19, tela de Consumo de IA): é a margem da
  // plataforma, e com ela na mão esta tela derivava o custo bruto por divisão. Todo valor que
  // o CMCRM exibe é o já faturado, com markup embutido.
  billing_cycle: {
    cycle_start: string | null;
    next_due_date: string | null;
    billing_due_day: number | null;
    cycle_call_count: number | null;
    cycle_billed_cost_usd: number | null;
  } | null;
  last_heartbeat_at: string | null;
}

export interface AiProxyTestResultDto {
  text: string;
  billed_cost_usd: number;
}

export function getAiGovernanceStatus(): Promise<AiGovernanceStatusDto> {
  return apiGet("/billing/ai-governance");
}

/** Fase 12 (doc 10 §3): ação real com custo real, restrita a `OrgAdminGuard` no backend. */
export function runAiProxyTest(prompt: string): Promise<AiProxyTestResultDto> {
  return apiPost("/billing/ai-proxy-test", { prompt });
}

export function getAiCard(): Promise<AiBillingCardDto> {
  return apiGet("/billing/ai-card");
}

/**
 * `groupBy=user` vira `group_by=actor` do lado do CMSaaS — a traducao acontece na API, nao
 * aqui: a tela fala a lingua do produto ("por usuario"), nao a da plataforma ("por ator").
 */
export function getAiUsage(groupBy: AiUsageGroupBy): Promise<AiUsageDto> {
  return apiGet(`/billing/ai-usage?groupBy=${groupBy}`);
}
