/**
 * Tempo por etapa, conversão etapa a etapa e gargalos (doc 14 §2 Fase 5 escopo 1 e 3).
 *
 * --- O pré-requisito, verificado antes de escrever isto -------------------------------------
 * O §2 avisa: "gargalo e tempo-médio-na-etapa exigem histórico de transição de etapa. Verificar
 * se `audit_log` cobre; se não, criar tabela dedicada".
 *
 * **`audit_log` NÃO cobre, e a tabela dedicada JÁ EXISTE** — nenhuma das duas metades da
 * instrução se aplicou literalmente:
 * - `audit_log` grava `to_jsonb(old)`/`to_jsonb(new)` da linha de `opportunities` a cada UPDATE.
 *   Daria para inferir mudança de `stage_id`, mas junto com toda edição de qualquer campo, e a
 *   Fase 1 passou a **redigir** entradas do ledger no direito ao esquecimento: uma série
 *   temporal construída sobre ele mudaria retroativamente quando um titular fosse esquecido.
 * - `opportunity_stage_history` (migration 0005) é append-only, tem `from_stage_id`/`to_stage_id`
 *   /`changed_at`/`changed_by_user_id`, e é escrita em `create()` e em `moveStage()`.
 *
 * --- A honestidade que o §2 exige -----------------------------------------------------------
 * "a métrica só fica confiável depois de acumular histórico" não é ressalva de rodapé: o cálculo
 * devolve `sampleSize` por etapa e `historySince` global, e a tela mostra os dois. Uma média de
 * dias tirada de 2 transições não é uma média — e uma etapa em que ninguém saiu ainda não tem
 * tempo de permanência, tem tempo de espera (`avgDaysCurrent`), que é outra coisa e por isso é
 * outro campo.
 */

import { valorNaMoedaBase } from "../shared/moeda.js";
import { STALE_STAGE_DAYS } from "./risk-assessment.js";

export interface StageTransitionLike {
  opportunityId: string;
  fromStageId: string | null;
  toStageId: string;
  toStageName: string;
  toStageType: string;
  toStageOrder: number;
  pipelineId: string;
  changedAt: Date | string;
  status: string;
  value: number | string;
  currency?: string | null;
  ownerUserId: string | null;
  dealType: string;
}

export interface StageDurationDto {
  stageId: string;
  stageName: string;
  stageOrder: number;
  stageType: string;
  pipelineId: string;
  /** Entradas nesta etapa em toda a série. */
  entries: number;
  /** Quantas dessas entradas já saíram — é o `n` da média de permanência. */
  sampleSize: number;
  /** Média de dias entre entrar e sair, só de quem já saiu. `null` = ninguém saiu ainda. */
  avgDaysCompleted: number | null;
  /** Oportunidades ABERTAS paradas nesta etapa agora. */
  currentCount: number;
  /** Há quantos dias estão paradas, em média. */
  avgDaysCurrent: number | null;
  /** Valor aberto parado nesta etapa. */
  currentValue: number;
  /** Das que entraram, quantas seguiram para uma etapa posterior (não perdida). */
  advancedCount: number;
  /** `advancedCount / entries`. `null` quando ninguém entrou. */
  conversionRate: number | null;
  /** Das que entraram, quantas terminaram em etapa perdida. */
  lostCount: number;
}

export interface StageAnalyticsResult {
  stages: StageDurationDto[];
  /** Transição mais antiga da série — o começo real do histórico disponível. */
  historySince: string | null;
  /** Total de transições consideradas (inclui as de criação). */
  transitionsCount: number;
  /** Dias cobertos pela série. Abaixo de ~30 a média de permanência é indicativa, não conclusiva. */
  historyDays: number | null;
  /** Etapa apontada como gargalo, com o porquê. `null` quando não há amostra para afirmar. */
  bottleneck: { stageId: string; stageName: string; reason: string } | null;
  /**
   * Dias de espera a partir dos quais uma oportunidade aberta conta como parada — o MESMO
   * número que `assessOpportunityRisk` usa e que filtra a lista "Negócios parados". Vai no
   * payload em vez de a tela ter a própria cópia: o limite que o gráfico desenha e o limite
   * que decide o selo de risco têm de ser um só, ou a tela contradiz a si mesma.
   */
  staleStageDays: number;
}

const MIN_SAMPLE_FOR_BOTTLENECK = 3;
/**
 * Permanência mínima para afirmar gargalo (achado da crítica visual da Fase 5). Sem este piso,
 * uma base recém-populada — em que as transições acontecem com segundos de diferença — produzia
 * "gargalo: Novo Lead, maior permanência média (0.0 dias)". Zero dia não é gargalo: é ausência
 * de tempo decorrido, e apontar isso como diagnóstico ensina o gestor a desconfiar da tela.
 */
const MIN_DAYS_FOR_BOTTLENECK = 1;

/**
 * `now` entra por parâmetro (nunca `new Date()` aqui dentro) para o cálculo ser determinístico
 * em teste — mesma disciplina já usada em `AnalyticsService.pipelineOverview`.
 */
export function computeStageAnalytics(
  transitions: StageTransitionLike[],
  now: Date,
  filter?: { pipelineId?: string; dealType?: string; ownerUserId?: string },
): StageAnalyticsResult {
  const rows = transitions.filter((t) => {
    if (filter?.pipelineId && t.pipelineId !== filter.pipelineId) return false;
    if (filter?.dealType && t.dealType !== filter.dealType) return false;
    if (filter?.ownerUserId && t.ownerUserId !== filter.ownerUserId) return false;
    return true;
  });
  if (rows.length === 0) {
    return {
      stages: [],
      historySince: null,
      transitionsCount: 0,
      historyDays: null,
      bottleneck: null,
      staleStageDays: STALE_STAGE_DAYS,
    };
  }

  const byOpportunity = new Map<string, StageTransitionLike[]>();
  for (const row of rows) {
    const list = byOpportunity.get(row.opportunityId) ?? [];
    list.push(row);
    byOpportunity.set(row.opportunityId, list);
  }

  interface Acc {
    stageId: string;
    stageName: string;
    stageOrder: number;
    stageType: string;
    pipelineId: string;
    entries: number;
    completedDays: number[];
    currentDays: number[];
    currentValue: number;
    advancedCount: number;
    lostCount: number;
  }
  const acc = new Map<string, Acc>();
  const ensure = (row: StageTransitionLike): Acc => {
    const existing = acc.get(row.toStageId);
    if (existing) return existing;
    const created: Acc = {
      stageId: row.toStageId,
      stageName: row.toStageName,
      stageOrder: row.toStageOrder,
      stageType: row.toStageType,
      pipelineId: row.pipelineId,
      entries: 0,
      completedDays: [],
      currentDays: [],
      currentValue: 0,
      advancedCount: 0,
      lostCount: 0,
    };
    acc.set(row.toStageId, created);
    return created;
  };

  for (const [, history] of byOpportunity) {
    const ordered = [...history].sort(
      (a, b) => new Date(a.changedAt).getTime() - new Date(b.changedAt).getTime(),
    );
    const last = ordered.at(-1)!;
    const endedLost = last.toStageType === "perdida";

    for (let index = 0; index < ordered.length; index += 1) {
      const current = ordered[index]!;
      const next = ordered[index + 1];
      const bucket = ensure(current);
      bucket.entries += 1;

      const enteredAt = new Date(current.changedAt).getTime();
      if (next) {
        bucket.completedDays.push((new Date(next.changedAt).getTime() - enteredAt) / 86_400_000);
        // "Avançou" = foi para uma etapa de ordem maior e não terminou perdida. Voltar de etapa
        // (acontece) não conta como avanço, e não pode contar: infla a conversão da etapa da qual
        // a oportunidade saiu para trás.
        if (next.toStageOrder > current.toStageOrder && next.toStageType !== "perdida") {
          bucket.advancedCount += 1;
        }
      } else if (current.status === "aberta") {
        bucket.currentDays.push((now.getTime() - enteredAt) / 86_400_000);
        bucket.currentValue += valorNaMoedaBase(current);
      }
      if (endedLost && current.toStageType !== "perdida") bucket.lostCount += 1;
    }
  }

  const avg = (values: number[]): number | null =>
    values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

  const stages: StageDurationDto[] = [...acc.values()]
    .map((bucket) => ({
      stageId: bucket.stageId,
      stageName: bucket.stageName,
      stageOrder: bucket.stageOrder,
      stageType: bucket.stageType,
      pipelineId: bucket.pipelineId,
      entries: bucket.entries,
      sampleSize: bucket.completedDays.length,
      avgDaysCompleted: avg(bucket.completedDays),
      currentCount: bucket.currentDays.length,
      avgDaysCurrent: avg(bucket.currentDays),
      currentValue: bucket.currentValue,
      advancedCount: bucket.advancedCount,
      conversionRate: bucket.entries > 0 ? bucket.advancedCount / bucket.entries : null,
      lostCount: bucket.lostCount,
    }))
    .sort((a, b) => a.stageOrder - b.stageOrder);

  const times = rows.map((r) => new Date(r.changedAt).getTime());
  const oldest = Math.min(...times);
  const historyDays = (now.getTime() - oldest) / 86_400_000;

  // Gargalo é uma afirmação, e afirmação precisa de amostra. Só etapas ABERTAS competem (ganha/
  // perdida são destinos, não pontos de espera), e só as que têm ao menos 3 saídas medidas.
  const candidates = stages.filter(
    (s) =>
      s.stageType === "aberta" &&
      s.sampleSize >= MIN_SAMPLE_FOR_BOTTLENECK &&
      s.avgDaysCompleted !== null &&
      s.avgDaysCompleted >= MIN_DAYS_FOR_BOTTLENECK,
  );
  let bottleneck: StageAnalyticsResult["bottleneck"] = null;
  if (candidates.length > 0) {
    const slowest = candidates.reduce((worst, s) =>
      (s.avgDaysCompleted ?? 0) > (worst.avgDaysCompleted ?? 0) ? s : worst,
    );
    const worstConversion = candidates.reduce((worst, s) =>
      (s.conversionRate ?? 1) < (worst.conversionRate ?? 1) ? s : worst,
    );
    bottleneck =
      slowest.stageId === worstConversion.stageId
        ? {
            stageId: slowest.stageId,
            stageName: slowest.stageName,
            reason: `entre as etapas com amostra suficiente, é a de maior permanência média (${slowest.avgDaysCompleted!.toFixed(1)} dias, n=${slowest.sampleSize}) e menor conversão (${((slowest.conversionRate ?? 0) * 100).toFixed(0)}%)`,
          }
        : {
            stageId: slowest.stageId,
            stageName: slowest.stageName,
            reason: `entre as etapas com amostra suficiente, é a de maior permanência média: ${slowest.avgDaysCompleted!.toFixed(1)} dias (amostra: ${slowest.sampleSize})`,
          };
  }

  return {
    stages,
    historySince: new Date(oldest).toISOString(),
    transitionsCount: rows.length,
    historyDays,
    bottleneck,
    staleStageDays: STALE_STAGE_DAYS,
  };
}
