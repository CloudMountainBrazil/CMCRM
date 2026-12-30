import {
  attainmentRatio,
  findMetric,
  type MetricDefinition,
} from "../sales-targets/metric-catalog.js";

/**
 * Apuração das metas multi-métrica (doc 14 §2 Fase 5 escopo 4).
 *
 * Funções puras de propósito: recebem o dado já carregado pelo `AnalyticsService` e devolvem
 * números. É o que torna testável por unitário a parte que erra em silêncio — a direção
 * ("menor é melhor") e a soma da cascata —, sem precisar de banco.
 *
 * ⚠ Duas classes de métrica convivem aqui e a diferença importa na leitura:
 * - **acumulada no período** (receita, reuniões, tarefas): o número é a soma do que aconteceu
 *   entre `periodStart` e `periodEnd`;
 * - **foto do agora** (pipeline aberto, forecast, oportunidades sem próxima ação): o número é o
 *   estado de hoje, e comparar com uma meta de um período passado não significa nada. Cada
 *   definição diz qual é qual em `sourceNote`, e a resposta marca `snapshot: true`.
 */

import { somaNaMoedaBase, valorNaMoedaBase } from "../shared/moeda.js";

export interface MeasurementInput {
  /** `null` = organização inteira (topo da cascata). */
  ownerIds: string[] | null;
  periodStart: Date;
  periodEnd: Date;
}

export interface ClosedOpportunityLike {
  ownerUserId: string | null;
  stageType: string;
  value: number | string;
  currency?: string | null;
  closedAt: Date | string;
  createdAt: Date | string;
}

export interface OpenOpportunityLike {
  ownerUserId: string | null;
  value: number | string;
  currency?: string | null;
  probability: number | null;
  nextAction: string | null;
  createdAt: Date | string;
  status: string;
}

export interface ActivityLike {
  userId: string | null;
  at: Date | string | null;
}

/**
 * CMPEX F7 (L7): o delta ASSINADO de um aditivo (livro `opportunity_addendum_ledger`), com moeda e
 * sinal. Entra só em `receita_ganha`; fora de `negocios_ganhos` e `ticket_medio` (R5 l.123).
 */
export interface AddendumDeltaLike {
  ownerUserId: string | null;
  value: number | string;
  currency?: string | null;
  occurredAt: Date | string;
}

export interface MeasurementData {
  closed: ClosedOpportunityLike[];
  /** Ausente = organização sem aditivo; o resultado é o de antes. */
  addendumDeltas?: AddendumDeltaLike[];
  open: OpenOpportunityLike[];
  meetings: ActivityLike[];
  tasksCompleted: ActivityLike[];
  communications: ActivityLike[];
  responseHours: Array<{ assigneeUserId: string | null; hours: number }>;
}

const SNAPSHOT_METRICS = new Set([
  "pipeline_aberto",
  "forecast_ponderado",
  "cobertura_pipeline",
  "oportunidades_sem_proxima_acao",
]);

function inScope(ownerIds: string[] | null, userId: string | null): boolean {
  if (ownerIds === null) return true;
  return userId !== null && ownerIds.includes(userId);
}

function inPeriod(value: Date | string | null, start: Date, end: Date): boolean {
  if (value === null) return false;
  const at = new Date(value);
  return at >= start && at <= end;
}

function countActivities(rows: ActivityLike[], input: MeasurementInput): number {
  return rows.filter(
    (row) =>
      inScope(input.ownerIds, row.userId) && inPeriod(row.at, input.periodStart, input.periodEnd),
  ).length;
}

/**
 * Valor real da métrica. `null` = **não há dado suficiente para apurar** (doc 14 §1.2 princípio
 * 5) — nunca 0 disfarçado de resultado: zero venda e nenhuma venda fechada são coisas
 * diferentes para um ciclo de venda médio.
 */
export function measureMetric(
  metricKey: string,
  input: MeasurementInput,
  data: MeasurementData,
): number | null {
  const wonInPeriod = data.closed.filter(
    (o) =>
      o.stageType === "ganha" &&
      inScope(input.ownerIds, o.ownerUserId) &&
      inPeriod(o.closedAt, input.periodStart, input.periodEnd),
  );
  const lostInPeriod = data.closed.filter(
    (o) =>
      o.stageType === "perdida" &&
      inScope(input.ownerIds, o.ownerUserId) &&
      inPeriod(o.closedAt, input.periodStart, input.periodEnd),
  );
  const openInScope = data.open.filter(
    (o) => o.status === "aberta" && inScope(input.ownerIds, o.ownerUserId),
  );

  switch (metricKey) {
    case "receita_ganha":
      return (
        somaNaMoedaBase(wonInPeriod) +
        somaNaMoedaBase(
          (data.addendumDeltas ?? []).filter(
            (d) =>
              inScope(input.ownerIds, d.ownerUserId) &&
              inPeriod(d.occurredAt, input.periodStart, input.periodEnd),
          ),
        )
      );
    case "negocios_ganhos":
      return wonInPeriod.length;
    case "ticket_medio":
      return wonInPeriod.length > 0 ? somaNaMoedaBase(wonInPeriod) / wonInPeriod.length : null;
    case "reunioes_realizadas":
      return countActivities(data.meetings, input);
    case "tarefas_concluidas":
      return countActivities(data.tasksCompleted, input);
    case "comunicacoes_tratadas":
      return countActivities(data.communications, input);
    case "oportunidades_criadas":
      return data.open
        .concat(
          data.closed.map((c) => ({
            ownerUserId: c.ownerUserId,
            value: c.value,
            currency: c.currency,
            probability: null,
            nextAction: null,
            createdAt: c.createdAt,
            status: "fechada",
          })),
        )
        .filter(
          (o) =>
            inScope(input.ownerIds, o.ownerUserId) &&
            inPeriod(o.createdAt, input.periodStart, input.periodEnd),
        ).length;
    case "pipeline_aberto":
      return somaNaMoedaBase(openInScope);
    case "forecast_ponderado":
      return openInScope.reduce(
        (sum, o) => sum + (valorNaMoedaBase(o) * (o.probability ?? 0)) / 100,
        0,
      );
    case "cobertura_pipeline":
      // Cobertura só existe contra uma meta de receita; quem tem esse número é o chamador
      // (`AnalyticsService`), que conhece as outras metas do mesmo escopo. Aqui devolve o
      // pipeline aberto, e a razão é feita lá — manter isso puro evita passar o catálogo
      // inteiro de metas para dentro de uma função de medição.
      return somaNaMoedaBase(openInScope);
    case "taxa_vitoria": {
      const total = wonInPeriod.length + lostInPeriod.length;
      return total > 0 ? (wonInPeriod.length / total) * 100 : null;
    }
    case "ciclo_venda_dias":
      return wonInPeriod.length > 0
        ? wonInPeriod.reduce(
            (sum, o) =>
              sum +
              Math.max(0, new Date(o.closedAt).getTime() - new Date(o.createdAt).getTime()) /
                86_400_000,
            0,
          ) / wonInPeriod.length
        : null;
    case "tempo_resposta_horas": {
      const inScopeRows = data.responseHours.filter((row) =>
        inScope(input.ownerIds, row.assigneeUserId),
      );
      return inScopeRows.length > 0
        ? inScopeRows.reduce((sum, row) => sum + row.hours, 0) / inScopeRows.length
        : null;
    }
    case "oportunidades_sem_proxima_acao":
      return openInScope.filter((o) => !o.nextAction).length;
    default:
      return null;
  }
}

export function isSnapshotMetric(metricKey: string): boolean {
  return SNAPSHOT_METRICS.has(metricKey);
}

export interface TargetProgress {
  actual: number | null;
  attainment: number | null;
  status: "sem_dado" | "atingida" | "no_caminho" | "em_risco";
  snapshot: boolean;
  metric: MetricDefinition | null;
}

/**
 * Situação da meta.
 *
 * Para métrica **acumulada e somável** (receita, reuniões, tarefas), `no_caminho` compara o
 * atingimento com **a fração do período já decorrida**: 40% da meta no dia 10 de um mês é bom,
 * no dia 28 não é. Comparar com 100% liso pintaria de vermelho toda meta em curso.
 *
 * ⚠ Para média, taxa e foto do agora (ciclo de venda, taxa de vitória, pipeline aberto), o
 * pro-rata **não se aplica** e usá-lo é um erro de leitura: um ciclo de venda médio não cresce
 * proporcionalmente ao calendário — no dia 12 de um mês de 31, um ciclo que dobrou (50% de
 * atingimento) passaria por "no caminho" só porque 39% do período decorreu. Nessas métricas o
 * alvo vale integralmente o tempo todo, e a comparação é direta.
 */
export function evaluateTarget(
  metricKey: string,
  targetValue: number,
  actual: number | null,
  periodStart: Date,
  periodEnd: Date,
  now: Date,
): TargetProgress {
  const metric = findMetric(metricKey) ?? null;
  if (actual === null || metric === null) {
    return {
      actual,
      attainment: null,
      status: "sem_dado",
      snapshot: isSnapshotMetric(metricKey),
      metric,
    };
  }
  const attainment = attainmentRatio(metric.direction, targetValue, actual);
  if (attainment === null) {
    return {
      actual,
      attainment: null,
      status: "sem_dado",
      snapshot: isSnapshotMetric(metricKey),
      metric,
    };
  }
  const accumulates = metric.additive && metric.direction === "maior_melhor";
  let expected = 1;
  if (accumulates) {
    const total = periodEnd.getTime() - periodStart.getTime();
    const elapsed = Math.min(
      Math.max(now.getTime() - periodStart.getTime(), 0),
      Math.max(total, 1),
    );
    expected = total > 0 ? elapsed / total : 1;
  }
  const status: TargetProgress["status"] =
    attainment >= 1 ? "atingida" : attainment >= expected * 0.9 ? "no_caminho" : "em_risco";
  return { actual, attainment, status, snapshot: isSnapshotMetric(metricKey), metric };
}

/**
 * Cascata: quanto das filhas já cobre a meta do pai. Só faz sentido em métrica somável — a
 * média das taxas de vitória de três vendedores não é a taxa do time, e mostrar "faltam 12
 * pontos percentuais para alocar" seria inventar uma conta. Por isso o retorno é `null` para
 * métrica não somável, e a tela diz isso em vez de somar errado.
 */
export function summarizeCascade(
  additive: boolean,
  parentValue: number,
  childValues: number[],
): { allocated: number; unallocated: number; overAllocated: boolean } | null {
  if (!additive) return null;
  const allocated = childValues.reduce((sum, value) => sum + value, 0);
  return {
    allocated,
    unallocated: parentValue - allocated,
    overAllocated: allocated > parentValue,
  };
}
