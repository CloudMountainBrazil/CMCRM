import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { sql } from "kysely";
import {
  resolveBudgetPeriod,
  somaPendenteDoOutbox,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { relativeDeltaPct, trendOf, type TrendDirection } from "../../common/trend-window.js";
import { KYSELY_DB } from "../../db/db.module.js";
import { PlatformOperationsService } from "../platform-operations/platform-operations.service.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 1 / decisão D02) — **card de billing de IA**:
 * faturado-plataforma e estimado-chave-própria lado a lado, total e barra de orçamento.
 *
 * **Origem da execução (INT-008/B-F4-001, 11/11/2026)**: `ai_runs.pricing_source = 'proxy'` é a
 * execução que passou pelo `ai-proxy` do CMSaaS — o `cost_usd` dela é o `billed_cost_usd` que a
 * plataforma bilhetou, e a MESMA chamada já está em `platformBilled`. Somá-la de novo como
 * "estimado de chave própria" dobrava o custo (e inflava o orçamento). Por isso só as execuções
 * com credencial da organização (`catalog`/`fallback`/`null`) formam `ownKeyEstimated`; as de
 * proxy aparecem em `viaPlatformProxy`, só para contagem, e NÃO entram no total.
 *
 * Os dois números medem coisas diferentes e é por isso que D02 pede os dois:
 * - **faturado-plataforma** (`ia_kb_billing.cycle_billed_cost_usd`, vindo do heartbeat do
 *   CMSaaS) é o que a plataforma **cobra** pelo ciclo, JÁ com markup — a fatura.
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
  /**
   * Chave do período do orçamento (contrato f4-cmcrm-r6f): `AAAA-MM-DD` do início do CICLO de
   * cobrança do CMSaaS (ex.: `2026-10-10`) ou, sem heartbeat/ciclo conhecido, `AAAA-MM` do mês
   * civil UTC. O nome `monthKey` ficou por compatibilidade com a tela.
   */
  monthKey: string;
  /** `ciclo` = recorte pelo ciclo de cobrança; `mes-civil` = fallback declarado (sem ciclo recebido). */
  periodSource: "ciclo" | "mes-civil";
  /** Início (ISO) do período em que `ownKeyEstimated`/`breakdown` foram somados. */
  periodStart: string;
  /**
   * O que a plataforma cobra no ciclo (CMSaaS, JÁ com markup) — null quando não há heartbeat.
   *
   * **Não existe `realCostUsd` aqui, e não é omissão.** A chave de IA passa a viver no CMSaaS,
   * uma por instalação, com markup e ciclo próprios: custo bruto e margem são dado da
   * PLATAFORMA e ficam só lá. Este campo existia e vinha sempre `null` porque o heartbeat
   * nunca mandou `real_cost_usd` — devolver `null` para um número que a instalação não pode
   * ver é pior que não ter o campo, porque parece defeito de dado em vez de fronteira
   * deliberada. Mesmo motivo para `markup_percent` não subir daqui (ver `BillingService`).
   */
  platformBilled: {
    billedCostUsd: number | null;
    callCount: number | null;
    cycleStart: string | null;
    /** Fim do ciclo = próximo vencimento (`next_due_date`); o heartbeat não manda `cycle_end`. */
    nextDueDate: string | null;
    billingDueDay: number | null;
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
  /**
   * Execuções que passaram pelo proxy do CMSaaS (`pricing_source = 'proxy'`). O custo delas JÁ
   * está em `platformBilled` — este bloco existe para contar, não para somar.
   */
  viaPlatformProxy: {
    runCount: number;
    costUsd: number;
  };
  /**
   * Faturado pela plataforma + estimado só das execuções com credencial própria — o número que
   * o dono do produto quer ver primeiro. Nunca soma a mesma chamada duas vezes.
   */
  totalCostUsd: number;
  budget: {
    monthlyBudgetUsd: number;
    /** Consumo contra o teto = `totalCostUsd` (faturado + chave própria), 6 casas (não arredondar aqui). */
    currentMonthUsageUsd: number;
    /** Percentual consumido do orçamento, ou null quando não há orçamento definido. */
    usedPercent: number | null;
    /**
     * doc 21 Fase 2 — a variação do CONSUMO do mês, e o cuidado que ela exige.
     *
     * O cartão de orçamento na tela tem o teto como valor, mas fala de consumo: sua legenda é
     * "% do teto, por custo estimado do mês". A variação, então, é do consumo — e a base tem
     * que ser apurada do MESMO jeito que o número comparado, ou o delta mede a diferença entre
     * duas apurações em vez da diferença entre dois meses.
     *
     * Por isso `comparableCurrentUsd` NÃO é `currentMonthUsageUsd`: aquele é o acumulador da
     * organização (`ai_current_month_usage_usd`, incrementado em tempo real), e este é a soma de
     * `ai_runs` do mês — a mesma fórmula usada para `previousMonthUsageUsd`. Comparar o
     * acumulador de hoje com uma soma de ontem misturaria as duas.
     *
     * **Período (r6f)**: o recorte agora é o CICLO de cobrança (10 a 10) — o mesmo do faturado
     * do CMSaaS e do acumulador que bloqueia a execução —, e o "anterior" é o ciclo anterior.
     * Sem ciclo recebido, o recorte cai para o mês civil UTC (`periodSource = "mes-civil"`).
     * Os campos `previousMonthKey`/`previousMonthUsageUsd` guardam o nome antigo, mas dizem
     * "período anterior".
     *
     * `null` quando não há mês anterior com execução registrada: sem base, sem variação.
     */
    usageTrend: {
      previousMonthKey: string;
      previousMonthUsageUsd: number;
      comparableCurrentUsd: number;
      deltaPct?: number;
      trend: TrendDirection;
    } | null;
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

/**
 * Forma REAL de `platform_installation_status.ia_kb_billing`, medida no banco de
 * `cmcrm-dev-01` em 21/08/2026 — a mesma que `apps/web/src/api/billing.ts` já documentava
 * desde a Fase 14 do doc 10.
 *
 * O que estava escrito aqui (`cycle_end`/`real_cost_usd`/`billed_cost_usd`/`call_count`/
 * `status`) era a forma ASSUMIDA na Fase 12 e nunca bateu com o que o CMSaaS grava. O efeito
 * não era um erro visível: `cycle?.billed_cost_usd` simplesmente nunca casava, então
 * `platformBilled.billedCostUsd` saía `null` mesmo com ciclo faturado de verdade no banco —
 * e o card entendia isso como "sem heartbeat", inclusive imprimindo a nota que diz isso.
 * O front corrigiu os nomes na Fase 14; o backend ficou para trás.
 */
interface IaKbBillingCycleShape {
  cycle_start?: string;
  next_due_date?: string;
  billing_due_day?: number;
  markup_percent?: number;
  cycle_call_count?: number;
  cycle_billed_cost_usd?: number | string;
}

/**
 * Variação do consumo do mês contra o mês anterior (doc 21 Fase 2).
 *
 * **Polaridade `menor-e-melhor`**: este é o cartão do ORÇAMENTO, e a pergunta que ele responde é
 * quanta folga sobrou até o teto. Consumir menos é mais folga, e sai verde. Não é um juízo sobre
 * usar IA — é a leitura de negócio deste cartão específico, que é o que `trend` significa (ver o
 * cabeçalho do `KpiCard`).
 *
 * Sem mês anterior com execução nenhuma não há base: devolve `null`, e o cartão fica sem a linha
 * de variação em vez de afirmar uma direção a partir de zero.
 */
function montarVariacaoDeConsumo(
  atual: number,
  anterior: number,
  previousMonthKey: string,
): AiBillingCardDto["budget"]["usageTrend"] {
  if (anterior <= 0) return null;
  const deltaPct = relativeDeltaPct(atual, anterior);
  return {
    previousMonthKey,
    previousMonthUsageUsd: anterior,
    comparableCurrentUsd: atual,
    deltaPct,
    trend: trendOf(deltaPct, "menor-e-melhor"),
  };
}

interface LinhaDeCusto {
  pricingSource: string | null;
  isSystem: boolean;
  runCount: number;
  costUsd: number;
}

/**
 * Separa as execuções por origem e fecha o total sem contagem dupla: `proxy` = faturado pela
 * plataforma (já em `platformBilledUsd`); o resto = credencial própria, estimado localmente.
 * Exportada para o teste unitário exercitar as duas origens sem subir banco.
 */
export function consolidarCustos(
  linhas: LinhaDeCusto[],
  platformBilledUsd: number | null,
  offlinePendenteUsd = 0,
) {
  const soma = (xs: LinhaDeCusto[]) => xs.reduce((acc, r) => acc + r.costUsd, 0);
  const viaProxy = linhas.filter((r) => r.pricingSource === "proxy");
  // IAcache (D17): `pricing_source = 'offline'` é gasto direto no provedor. NÃO é "chave própria
  // estimada" nem está (ainda) no faturado: entra no total só pelo que o CMSaaS ainda não
  // conhece (outbox pendente). O já aceito já está em `platformBilled` — somar a linha de
  // `ai_runs` de novo seria a contagem dupla do INT-008.
  const viaOffline = linhas.filter((r) => r.pricingSource === "offline");
  const proprias = linhas.filter(
    (r) => r.pricingSource !== "proxy" && r.pricingSource !== "offline",
  );
  const agentCostUsd = soma(proprias.filter((r) => !r.isSystem));
  const systemCostUsd = soma(proprias.filter((r) => r.isSystem));
  const ownTotal = agentCostUsd + systemCostUsd;
  return {
    ownKeyEstimated: {
      totalCostUsd: ownTotal,
      agentCostUsd,
      systemCostUsd,
      runCount: proprias.reduce((acc, r) => acc + r.runCount, 0),
      fallbackPricedCostUsd: soma(proprias.filter((r) => r.pricingSource === "fallback")),
    },
    viaPlatformProxy: {
      runCount: viaProxy.reduce((acc, r) => acc + r.runCount, 0),
      costUsd: soma(viaProxy),
    },
    viaOffline: {
      runCount: viaOffline.reduce((acc, r) => acc + r.runCount, 0),
      costUsd: soma(viaOffline),
      pendenteDeEnvioUsd: offlinePendenteUsd,
    },
    totalCostUsd: ownTotal + (platformBilledUsd ?? 0) + offlinePendenteUsd,
    /** Tudo o que `ai_runs` registrou no mês, das duas origens — base do delta contra o mês anterior. */
    allRunsCostUsd: soma(linhas),
  };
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
        .select(["ai_monthly_budget_usd as monthlyBudgetUsd"])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();

      /**
       * Recorte temporal: o MESMO período do acumulador que bloqueia a execução
       * (`resolveBudgetPeriod`, packages/db/src/ai-budget.ts) — ciclo de cobrança do CMSaaS, ou
       * mês civil UTC sem heartbeat. Comparar com um recorte diferente do acumulador seria
       * mostrar dois números que nunca fecham (foi o 0,941 × 0,5695 do r6a2).
       */
      const period = resolveBudgetPeriod(cycle, new Date());
      const monthKey = period.key;
      const previousMonthKey = period.previousStart
        .toISOString()
        .slice(0, period.source === "ciclo" ? 10 : 7);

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
        .where("started_at", ">=", period.start)
        .groupBy(["provider", "model", "pricing_source", sql`agent_key like 'sistema:%'`])
        .execute();

      // Período anterior, MESMA fórmula (soma de `ai_runs.cost_usd` no recorte) — é o que torna
      // o delta uma comparação entre dois períodos e não entre duas maneiras de contar.
      const anteriorRow = await trx
        .selectFrom("ai_runs")
        .select(sql<number>`coalesce(sum(cost_usd), 0)::float8`.as("costUsd"))
        .where("started_at", ">=", period.previousStart)
        .where("started_at", "<", period.start)
        .executeTakeFirst();
      const previousMonthUsageUsd = Number(anteriorRow?.costUsd ?? 0);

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

      // Faturado de um ciclo que já virou não se soma ao ciclo atual.
      const cicloEncerrado =
        period.source === "ciclo" &&
        period.start.getTime() !== Date.parse(cycle?.cycle_start ?? "");
      const ciclo = cicloEncerrado ? null : cycle;
      const platformBilledUsd =
        ciclo?.cycle_billed_cost_usd != null ? Number(ciclo.cycle_billed_cost_usd) : null;
      const { ownKeyEstimated, viaPlatformProxy, totalCostUsd, allRunsCostUsd } = consolidarCustos(
        rows,
        platformBilledUsd,
        await somaPendenteDoOutbox(trx),
      );
      const monthlyBudgetUsd = Number(org.monthlyBudgetUsd);
      // O consumo contra o teto é o total sem contagem dupla — não o acumulador do worker, que
      // soma `ai_runs` (inclusive as de proxy) e por isso diverge do faturado.
      const currentMonthUsageUsd = totalCostUsd;

      const notes: string[] = [];
      if (period.source === "mes-civil") {
        notes.push(
          "Nenhum ciclo de faturamento foi recebido do CMSaaS ainda: o orçamento e este cartão usam o mês civil (UTC) como período, não o ciclo de fatura — passam ao ciclo no primeiro heartbeat.",
        );
      }
      if (snapshot.ia_kb_billing_refused_at) {
        notes.push(
          `O faturamento enviado pelo CMSaaS em ${new Date(snapshot.ia_kb_billing_refused_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} não teve a origem confirmada e não foi aplicado: o valor faturado pode estar desatualizado.`,
        );
      }
      if (cicloEncerrado) {
        notes.push(
          "O último faturado recebido é de um ciclo já encerrado e não entra na soma deste ciclo.",
        );
      }
      if (platformBilledUsd === null && !cicloEncerrado) {
        notes.push(
          "Sem ciclo de faturamento recebido do CMSaaS (heartbeat ausente ou instalação sem resposta) — o faturado-plataforma não é exibido em vez de ser estimado.",
        );
      }
      if (viaPlatformProxy.runCount > 0) {
        notes.push(
          `${viaPlatformProxy.runCount} execução(ões) passaram pelo CMSaaS e já estão no valor faturado — não são somadas de novo como chave própria.`,
        );
      }
      if (ownKeyEstimated.fallbackPricedCostUsd > 0) {
        notes.push(
          "Parte do custo usa preço estimado (modelo fora do catálogo conferido) e está marcada como estimativa.",
        );
      }
      if (breakdown.some((row) => row.provider === null)) {
        notes.push(
          "Execuções mais antigas não registram provedor/modelo — aparecem como não registrado, nunca com um provedor presumido.",
        );
      }
      notes.push(
        "O histórico tem retenção configurável: o somatório cobre o período ainda disponível, não necessariamente o histórico completo.",
      );

      return {
        monthKey,
        periodSource: period.source,
        periodStart: period.start.toISOString(),
        platformBilled: {
          billedCostUsd: platformBilledUsd,
          callCount: ciclo?.cycle_call_count ?? null,
          cycleStart: ciclo?.cycle_start ?? null,
          nextDueDate: ciclo?.next_due_date ?? null,
          billingDueDay: ciclo?.billing_due_day ?? null,
        },
        ownKeyEstimated,
        viaPlatformProxy,
        totalCostUsd,
        budget: {
          monthlyBudgetUsd,
          currentMonthUsageUsd,
          usedPercent:
            monthlyBudgetUsd > 0 ? (currentMonthUsageUsd / monthlyBudgetUsd) * 100 : null,
          usageTrend: montarVariacaoDeConsumo(
            allRunsCostUsd,
            previousMonthUsageUsd,
            previousMonthKey,
          ),
        },
        breakdown,
        notes,
      } satisfies AiBillingCardDto;
    });
  }
}
