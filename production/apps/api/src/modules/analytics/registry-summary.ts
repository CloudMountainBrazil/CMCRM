import type { PipelineHealthMetrics } from "db";
import {
  apuratedSparkline,
  pointsDelta,
  relativeDeltaPct,
  trendOf,
  type TrendDirection,
  type TrendPolarity,
} from "../../common/trend-window.js";

/**
 * **Composição de variação e série a partir dos snapshots diários** — doc 21 Fase 2.
 *
 * Funções puras de propósito: recebem o valor de hoje (contado no banco pelo serviço dono) e
 * os pontos de `pipeline_health_snapshots`, e devolvem o que o `KpiCard` consome. Sem banco,
 * sem Nest — a regra de "quando existe série" e "qual unidade de variação" é a parte que
 * precisa de teste, e ela não deveria exigir um Postgres de pé para ser exercitada.
 */

export interface HealthSeriesPoint {
  capturedOn: string;
  metrics: PipelineHealthMetrics;
}

/** Indicador de CONTAGEM. Variação relativa, porque o número não é percentual. */
export interface CountTrendDto {
  value: number;
  /** O mesmo número na base de comparação, ou `null` quando não há base. */
  previous: number | null;
  deltaPct?: number;
  trend: TrendDirection;
  sparkline: number[];
}

/**
 * Indicador de COMPLETUDE — o que a tela mostra como "46%".
 *
 * Carrega as duas leituras porque o cartão usa as duas: o percentual é o valor, o absoluto é a
 * `scale` que ancora o percentual ("46% · 412 de 900", decisão da Fase 1). A variação é em
 * PONTOS PERCENTUAIS e nunca relativa: uma cobertura que foi de 40% para 50% subiu 10 pontos,
 * e dizer "+25%" no cartão de um número que já é percentual é responder outra pergunta.
 */
export interface CompletenessTrendDto {
  /** Contagem absoluta de hoje. */
  value: number;
  /** Denominador de hoje. */
  total: number;
  /** Proporção de hoje em PONTOS PERCENTUAIS (0–100). */
  percent: number;
  /** A mesma proporção na base de comparação, ou `null`. */
  previousPercent: number | null;
  deltaPts?: number;
  trend: TrendDirection;
  /** Série da PROPORÇÃO (0–100) — é a proporção que o cartão desenha, não o absoluto. */
  sparkline: number[];
}

function percentOf(parte: number, total: number): number {
  if (!Number.isFinite(parte) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.round((parte / total) * 1000) / 10;
}

function numeroOuNada(valor: unknown): number | undefined {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : undefined;
}

/**
 * O **sufixo contínuo mais recente** em que o campo existe nos snapshots.
 *
 * Campo novo de métrica só produz série daí para frente — a varredura guarda contadores, não o
 * dado bruto, então não há como reconstruir o passado. Na prática isso significa "desde o dia
 * em que este campo passou a ser medido", e é por isso que o corte é um sufixo e não um
 * filtro: se um dia do meio faltar (varredura revertida, linha antiga reescrita), filtrar
 * costuraria dois trechos NÃO adjacentes e os apresentaria como uma linha contínua. Cortar ali
 * perde dias; costurar inventa uma tendência.
 */
export function serieContinua(
  points: HealthSeriesPoint[],
  ler: (m: PipelineHealthMetrics) => number | undefined,
): { valores: number[]; desde: string | null } {
  const valores: number[] = [];
  let desde: string | null = null;
  for (let i = points.length - 1; i >= 0; i--) {
    const v = numeroOuNada(ler(points[i]!.metrics));
    if (v === undefined) break;
    valores.unshift(v);
    desde = points[i]!.capturedOn;
  }
  return { valores, desde };
}

/**
 * Indicador de contagem: variação relativa contra o ponto mais antigo da série contínua.
 *
 * A base é o começo da série, não o dia anterior — a janela é de sete dias e a pergunta do
 * cartão é "como está em relação à semana passada", não "em relação a ontem".
 */
export function countTrend(
  value: number,
  points: HealthSeriesPoint[],
  ler: (m: PipelineHealthMetrics) => number | undefined,
  polarity: TrendPolarity,
): CountTrendDto {
  const { valores } = serieContinua(points, ler);
  const sparkline = apuratedSparkline([...valores, value]);
  const previous = valores.length > 0 ? valores[0]! : null;
  const deltaPct = relativeDeltaPct(value, previous);
  return { value, previous, deltaPct, trend: trendOf(deltaPct, polarity), sparkline };
}

/**
 * Indicador de completude: proporção de hoje contra a proporção da base, em pontos.
 *
 * O corte de série é ditado pela PARTE (o campo novo) e não pelo total: `companiesTotal` já
 * existia nos snapshots antigos, e usá-lo como critério produziria uma série longa cujos
 * primeiros pontos teriam numerador ausente — a "meia série" que `EMPTY_METRICS` proíbe.
 */
export function completenessTrend(
  value: number,
  total: number,
  points: HealthSeriesPoint[],
  lerParte: (m: PipelineHealthMetrics) => number | undefined,
  lerTotal: (m: PipelineHealthMetrics) => number | undefined,
  polarity: TrendPolarity = "maior-e-melhor",
): CompletenessTrendDto {
  const { valores } = serieContinua(points, lerParte);
  const usaveis = points.slice(points.length - valores.length);
  const percentuais = usaveis.map((p, i) =>
    percentOf(valores[i]!, numeroOuNada(lerTotal(p.metrics)) ?? 0),
  );
  const percent = percentOf(value, total);
  const sparkline = apuratedSparkline([...percentuais, percent]);
  const previousPercent = percentuais.length > 0 ? percentuais[0]! : null;
  const deltaPts = pointsDelta(percent, previousPercent);
  return {
    value,
    total,
    percent,
    previousPercent,
    deltaPts,
    trend: trendOf(deltaPts, polarity),
    sparkline,
  };
}

/**
 * A nota que a tela mostra sobre a própria série. É a única coisa que separa "sem histórico" de
 * "histórico curto" — e desenhar as duas do mesmo jeito, sem dizer qual é qual, é o defeito que
 * `healthTrend` já resolvia com a mesma redação.
 */
export function notaDaSerie(
  pontosNaSerie: number,
  janelaDias: number,
  restrito: boolean,
): string | null {
  if (restrito) {
    return "A evolução no tempo é um agregado da organização inteira e não está disponível para o seu perfil de acesso.";
  }
  if (pontosNaSerie === 0) {
    return "A série começa a acumular na primeira varredura diária depois desta versão — ainda não há histórico para comparar.";
  }
  if (pontosNaSerie < janelaDias) {
    return `Série ainda curta (${pontosNaSerie} ponto(s) de ${janelaDias}): a comparação usa o ponto mais antigo já medido, não uma semana inteira.`;
  }
  return null;
}
