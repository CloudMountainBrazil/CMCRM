/**
 * **Janela de comparação, variação e série** — doc 21 Fase 2.
 *
 * Meu Dia foi a primeira tela a comparar um indicador com o próprio passado, e por isso este
 * motor nasceu dentro dela: `SPARK_DAYS`, as chaves de dia, o início da janela anterior e as
 * duas formas de variação viviam como constantes e expressões soltas em `today.service.ts`,
 * servindo uma única rota. Empresas, Contatos e Pipeline precisam exatamente do mesmo motor.
 *
 * Reescrevê-lo em cada serviço é como o percentual acabou com **sete implementações
 * divergentes** no web — metade recebendo fração, metade recebendo pontos percentuais, sem
 * nada no nome dizendo qual (ver o cabeçalho de `apps/web/src/shared/number.ts`). O remédio
 * aqui é o mesmo: um lugar só, e a unidade dita no nome da função.
 *
 * --- Três decisões que o desenho carrega ----------------------------------------------------
 *
 * 1. **Duas unidades de variação, ditas no nome.** `relativeDeltaPct` é variação RELATIVA
 *    (quanto o número mudou em relação a si mesmo); `pointsDelta` é diferença em PONTOS
 *    PERCENTUAIS, para indicador que JÁ é percentual. Uma taxa de aprovação que foi de 40%
 *    para 50% subiu 10 pontos — dizer "+25%" não é falso, é outra pergunta, e ninguém lê um
 *    cartão de "taxa de aprovação" esperando a resposta dessa outra pergunta.
 *
 * 2. **`trend` é direção de negócio, nunca sinal aritmético.** O `KpiCard` documenta isso no
 *    próprio cabeçalho: num indicador em que menor é melhor (tempo de resposta, contatos sem
 *    e-mail), uma queda é `positivo`. Por isso `trendOf` **exige** a polaridade do indicador e
 *    não tem default — um default acertaria em quatro casos e inverteria a leitura no quinto,
 *    em silêncio, que é a pior forma de errar isto.
 *
 * 3. **Sem base de comparação, `neutro`.** Ver `trendOf` — é a correção de um defeito real
 *    medido nesta fase, não uma preferência de estilo.
 */

/** Largura da janela, em dias. Era `SPARK_DAYS` em `today.service.ts`. */
export const TREND_WINDOW_DAYS = 7;

const DAY_MS = 86_400_000;

/**
 * Leitura de negócio da variação. `neutro` é o estado de **sem base de comparação** — o
 * indicador existe, a variação não foi apurada. É o mesmo vocabulário que `TodayTrendMetric`
 * já declarava e que `EMPTY_METRICS` já usa.
 */
export type TrendDirection = "positivo" | "negativo" | "neutro";

/**
 * Para qual lado este indicador é bom. Não há default de propósito: quem chama tem que dizer,
 * porque a resposta muda por indicador e não por tipo de dado.
 */
export type TrendPolarity = "maior-e-melhor" | "menor-e-melhor";

/** A forma que o `KpiCard` consome: valor, variação numa das duas unidades, direção e série. */
export interface TrendMetric {
  value: number;
  deltaPct?: number;
  deltaPts?: number;
  trend: TrendDirection;
  sparkline: number[];
}

export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function lastNDayKeys(n: number, now: Date = new Date()): string[] {
  const keys: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - i);
    keys.push(dayKey(d));
  }
  return keys;
}

export interface TrendWindow {
  /** Largura da janela, em dias. */
  days: number;
  /** As chaves `YYYY-MM-DD` da janela atual, da mais antiga para a mais recente. */
  dayKeys: string[];
  /** 00:00 UTC do dia mais antigo da janela atual. */
  cutoffStart: Date;
  /** 00:00 UTC do início da janela ANTERIOR — mesma largura, imediatamente antes. */
  previousWindowStart: Date;
}

/**
 * A janela atual e a anterior, de uma vez. `now` é injetável porque um teste que depende do
 * relógio do runner é um teste que falha sozinho na virada do dia.
 */
export function buildTrendWindow(days = TREND_WINDOW_DAYS, now: Date = new Date()): TrendWindow {
  const dayKeys = lastNDayKeys(days, now);
  const cutoffStart = new Date(`${dayKeys[0]}T00:00:00.000Z`);
  return {
    days,
    dayKeys,
    cutoffStart,
    previousWindowStart: new Date(cutoffStart.getTime() - days * DAY_MS),
  };
}

/**
 * Variação RELATIVA, em % inteiros. `previous` de 0 (ou ausente) devolve `undefined`, não
 * `Infinity` nem `100`: sair de zero não tem variação percentual definida, e inventar uma
 * ("+100%") é afirmar uma proporção que não existe.
 */
export function relativeDeltaPct(
  current: number,
  previous: number | null | undefined,
): number | undefined {
  if (previous === null || previous === undefined) return undefined;
  if (!Number.isFinite(previous) || !Number.isFinite(current)) return undefined;
  if (previous <= 0) return undefined;
  return Math.round(((current - previous) / previous) * 100);
}

/**
 * Diferença em PONTOS PERCENTUAIS, para indicador que já é percentual. Aqui `previous` de 0 é
 * uma base legítima (0% → 12% são 12 pontos), diferente de `relativeDeltaPct`.
 */
export function pointsDelta(
  current: number,
  previous: number | null | undefined,
): number | undefined {
  if (previous === null || previous === undefined) return undefined;
  if (!Number.isFinite(previous) || !Number.isFinite(current)) return undefined;
  return Math.round(current - previous);
}

/**
 * Direção de negócio da variação.
 *
 * ⚠ **Achado desta fase, e a razão de esta função existir.** O código de `today.service.ts`
 * fazia `trend: (deltaPct ?? 0) >= 0 ? "positivo" : "negativo"` nos três indicadores. O `??
 * 0` transforma *não apurado* em *zero*, e o `>= 0` transforma *zero* em *positivo*: um
 * indicador sem nenhuma base de comparação saía **verde**, afirmando uma melhora que ninguém
 * mediu. Isso contradiz o comentário do próprio tipo, que já declarava `neutro` como "o estado
 * de sem base de comparação", e contradiz `EMPTY_METRICS`, que zera a série exatamente para
 * não "afirmar uma tendência que ninguém apurou".
 *
 * Propagar essa expressão para as quatro telas novas multiplicaria por cinco um verde não
 * apurado — e justamente nas telas onde a série **começa vazia** (campo novo de métrica só
 * produz histórico daí para frente), ou seja, onde o caso "sem base" é o normal na primeira
 * semana, não a exceção.
 *
 * Aqui: sem delta → `neutro`. Delta exatamente zero → `neutro` também, porque "não mudou" não
 * é uma direção; pintar de verde um número que ficou parado é a mesma afirmação indevida em
 * grau menor.
 */
export function trendOf(delta: number | null | undefined, polarity: TrendPolarity): TrendDirection {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return "neutro";
  if (delta === 0) return "neutro";
  const bom = polarity === "maior-e-melhor" ? delta > 0 : delta < 0;
  return bom ? "positivo" : "negativo";
}

/**
 * Série só quando ela foi apurada de verdade.
 *
 * A regra vem de `EMPTY_METRICS` (`today-overview.service.ts`), literalmente: *"meia série é
 * pior que série nenhuma, porque o desenho afirma uma tendência que ninguém apurou"*.
 *
 * O mínimo é 2 e não 1 porque um ponto só, desenhado, vira uma reta horizontal — que o olho lê
 * como "estável", uma afirmação sobre o passado a partir de uma única medição do presente.
 * Dois pontos reais já são uma tendência real, ainda que curta; o `note` da resposta é quem
 * diz que ela é curta.
 */
export function apuratedSparkline(points: number[], minimo = 2): number[] {
  return points.length >= minimo ? points : [];
}
