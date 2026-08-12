import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { PlatformOperationsService } from "../platform-operations/platform-operations.service.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 1 / decisão D02) — **card de billing de IA**:
 * faturado-plataforma e estimado-chave-própria lado a lado, total e barra de orçamento.
 *
 * Os dois números medem coisas diferentes e é por isso que D02 pede os dois:
 * - **faturado-plataforma** (`ia_kb_billing.billed_cost_usd`, vindo do heartbeat do CMSaaS) é
 *   o que a plataforma **cobra** pelo ciclo, com markup — a fatura.
 * - **estimado-chave-própria** (soma de `ai_runs.cost_usd`) é o que as execuções com credencial
 *   da própria organização custaram, calculado pelo catálogo de preços do worker — estimativa.
 *
 * **O ajuste que a Fase 2 exigiu explicitamente** (doc 14 §2 Fase 3): a soma tem de incluir as
 * execuções de SISTEMA, não só as dos agentes do catálogo. A Fase 2 passou a registrar em
 * `ai_runs` o custo de briefing de reunião, transcrição, OCR de CNPJ e embeddings com
 * `agent_key` no formato reservado `sistema:<tarefa>`. Um card que filtrasse pelos agentes do
 * catálogo voltaria a subestimar o gasto — que é exatamente o defeito que a Fase 2 corrigiu.
 * Por isso a consulta **não filtra `agent_key`**: soma tudo e só *classifica* em duas linhas
 * (agentes vs. sistema) para exibição.
 *
 * **Proveniência (Fase 2, migration 0039)**: o card mostra POR ONDE o dinheiro saiu — provedor,
 * modelo e `pricing_source`. `pricing_source = 'fallback'` significa preço **estimado** (modelo
 * fora do catálogo conferido) e aparece marcado como estimativa, nunca como valor exato.
 *
 * **Escala**: `organizations.ai_current_month_usage_usd` é `numeric(14,6)` desde a Fase 2 — uma
 * execução custa ~US$ 0,0004 e o antigo `numeric(10,2)` somava 0,00. Aqui o valor é lido com as
 * 6 casas e o arredondamento acontece **só na exibição** (o front decide), nunca no dado.
 */

export interface AiBillingBreakdownRow {
  provider: string | null;
  model: string | null;
  /** 'catalog' = preço conferido; 'fallback' = estimativa; null = execução anterior à Fase 2. */
  pricingSource: string | null;
  runCount: number;
  costUsd: number;
  tokensInput: number;
  tokensOutput: number;
  tokensCachedInput: number;
}

export interface AiBillingCardDto {
  /** Mês de referência (`YYYY-MM`) do acumulado da organização. */
  monthKey: string;
  /** O que a plataforma cobra no ciclo (CMSaaS, com markup) — null quando não há heartbeat. */
  platformBilled: {
    billedCostUsd: number | null;
    realCostUsd: number | null;
    callCount: number | null;
    cycleStart: string | null;
    cycleEnd: string | null;
    status: string | null;
  };
  /** Estimativa da própria instalação, somada de `ai_runs` (inclui `sistema:*`). */
  ownKeyEstimated: {
    totalCostUsd: number;
    agentCostUsd: number;
    systemCostUsd: number;
    runCount: number;
    /** Parte do total cujo preço é estimado (`pricing_source = 'fallback'`). */
    fallbackPricedCostUsd: number;
  };
  /** Soma das duas fontes — o número que o dono do produto quer ver primeiro. */
  totalCostUsd: number;
  budget: {
    monthlyBudgetUsd: number;
    /** Acumulado real da organização, 6 casas (não arredondar aqui). */
    currentMonthUsageUsd: number;
    /** Percentual consumido do orçamento, ou null quando não há orçamento definido. */
    usedPercent: number | null;
  };
  /** Por onde o dinheiro saiu — provedor/modelo/procedência do preço. */
  breakdown: AiBillingBreakdownRow[];
  /**
   * Honestidade sobre dado ausente (§1.2 princípio 5): quando `ai_runs` tem retenção
   * configurada (Fase 1), o acumulado somado aqui cobre só o que sobrou da varredura — não
   * pode ser apresentado como histórico eterno.
   */
  notes: string[];
}

interface IaKbBillingCycleShape {
  cycle_start?: string;
  cycle_end?: string;
  real_cost_usd?: string;
  billed_cost_usd?: string;
  call_count?: number;
  status?: string;
}

@Injectable()
export class AiBillingCardService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PlatformOperationsService)
    private readonly platformOperations: PlatformOperationsService,
  ) {}

  async getCard(tenantContext: TenantContext): Promise<AiBillingCardDto> {
    const snapshot = await this.platformOperations.getIaKbBillingSnapshot();
    const cycle = (snapshot.ia_kb_billing ?? null) as IaKbBillingCycleShape | null;

    return withTenant(this.db, tenantContext, async (trx) => {
      const org = await trx
        .selectFrom("organizations")
        .select([
          "ai_monthly_budget_usd as monthlyBudgetUsd",
          "ai_current_month_usage_usd as currentMonthUsageUsd",
          "ai_current_month_key as currentMonthKey",
        ])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();

      /**
       * Recorte temporal: o mês do acumulado da organização (`ai_current_month_key`), para o
       * card bater com a barra de orçamento. Comparar com um recorte diferente do acumulado
       * seria mostrar dois números que nunca fecham.
       */
      const monthKey = org.currentMonthKey;

      const rows = await trx
        .selectFrom("ai_runs")
        .select([
          "provider",
          "model",
          "pricing_source as pricingSource",
          // `agent_key like 'sistema:%'` é o formato reservado pela Fase 2 (migration 0039).
          sql<boolean>`agent_key like 'sistema:%'`.as("isSystem"),
          sql<number>`count(*)::int`.as("runCount"),
          sql<number>`coalesce(sum(cost_usd), 0)::float8`.as("costUsd"),
          sql<number>`coalesce(sum(tokens_input), 0)::int`.as("tokensInput"),
          sql<number>`coalesce(sum(tokens_output), 0)::int`.as("tokensOutput"),
          sql<number>`coalesce(sum(tokens_cached_input), 0)::int`.as("tokensCachedInput"),
        ])
        .where(sql<boolean>`to_char(started_at, 'YYYY-MM') = ${monthKey}`)
        .groupBy(["provider", "model", "pricing_source", sql`agent_key like 'sistema:%'`])
        .execute();

      const agentCostUsd = rows.filter((r) => !r.isSystem).reduce((sum, r) => sum + r.costUsd, 0);
      const systemCostUsd = rows.filter((r) => r.isSystem).reduce((sum, r) => sum + r.costUsd, 0);
      const runCount = rows.reduce((sum, r) => sum + r.runCount, 0);
      const fallbackPricedCostUsd = rows
        .filter((r) => r.pricingSource === "fallback")
        .reduce((sum, r) => sum + r.costUsd, 0);
      const ownTotal = agentCostUsd + systemCostUsd;

      // Colapsa a dimensão agente/sistema — o breakdown é por procedência de custo, não por
      // origem da execução (que já aparece nas duas linhas de `ownKeyEstimated`).
      const breakdownMap = new Map<string, AiBillingBreakdownRow>();
      for (const row of rows) {
        const key = `${row.provider ?? ""}|${row.model ?? ""}|${row.pricingSource ?? ""}`;
        const existing = breakdownMap.get(key);
        if (existing) {
          existing.runCount += row.runCount;
          existing.costUsd += row.costUsd;
          existing.tokensInput += row.tokensInput;
          existing.tokensOutput += row.tokensOutput;
          existing.tokensCachedInput += row.tokensCachedInput;
        } else {
          breakdownMap.set(key, {
            provider: row.provider,
            model: row.model,
            pricingSource: row.pricingSource,
            runCount: row.runCount,
            costUsd: row.costUsd,
            tokensInput: row.tokensInput,
            tokensOutput: row.tokensOutput,
            tokensCachedInput: row.tokensCachedInput,
          });
        }
      }
      const breakdown = [...breakdownMap.values()].sort((a, b) => b.costUsd - a.costUsd);

      const platformBilledUsd =
        cycle?.billed_cost_usd != null ? Number(cycle.billed_cost_usd) : null;
      const monthlyBudgetUsd = Number(org.monthlyBudgetUsd);
      const currentMonthUsageUsd = Number(org.currentMonthUsageUsd);

      const notes: string[] = [];
      if (platformBilledUsd === null) {
        notes.push(
          "Sem ciclo de faturamento recebido do CMSaaS (heartbeat ausente ou módulo ia_kb desativado) — o faturado-plataforma não é exibido em vez de ser estimado.",
        );
      }
      if (fallbackPricedCostUsd > 0) {
        notes.push(
          "Parte do custo usa preço estimado (modelo fora do catálogo conferido) e está marcada como estimativa.",
        );
      }
      if (breakdown.some((row) => row.provider === null)) {
        notes.push(
          "Execuções anteriores à Fase 2 não registram provedor/modelo — aparecem como não registrado, nunca com um provedor presumido.",
        );
      }
      notes.push(
        "`ai_runs` tem retenção configurável (Fase 1): o somatório cobre o que a varredura de expurgo ainda não removeu, não o histórico completo.",
      );

      return {
        monthKey,
        platformBilled: {
          billedCostUsd: platformBilledUsd,
          realCostUsd: cycle?.real_cost_usd != null ? Number(cycle.real_cost_usd) : null,
          callCount: cycle?.call_count ?? null,
          cycleStart: cycle?.cycle_start ?? null,
          cycleEnd: cycle?.cycle_end ?? null,
          status: cycle?.status ?? null,
        },
        ownKeyEstimated: {
          totalCostUsd: ownTotal,
          agentCostUsd,
          systemCostUsd,
          runCount,
          fallbackPricedCostUsd,
        },
        totalCostUsd: ownTotal + (platformBilledUsd ?? 0),
        budget: {
          monthlyBudgetUsd,
          currentMonthUsageUsd,
          usedPercent:
            monthlyBudgetUsd > 0 ? (currentMonthUsageUsd / monthlyBudgetUsd) * 100 : null,
        },
        breakdown,
        notes,
      } satisfies AiBillingCardDto;
    });
  }
}
