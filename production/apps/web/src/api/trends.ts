import { formatDeltaPct, formatDeltaPts } from "../shared/number.js";

/**
 * **A ponte entre o comparativo do backend e a prop `delta` do `KpiCard`** — doc 21 Fase 2.
 *
 * As quatro telas da faixa consomem a mesma forma, e a conversão precisa acontecer num lugar
 * só por dois motivos que já custaram caro neste produto:
 *
 * 1. **A unidade tem que casar com o cartão.** Indicador de contagem usa variação relativa;
 *    indicador que já é percentual usa pontos percentuais. Escolher errado dá um número
 *    plausível — foi assim que o percentual acumulou sete implementações divergentes.
 * 2. **`trend` vem do servidor, não é derivado aqui.** É ele quem sabe se, naquele indicador,
 *    cair é bom (ver `common/trend-window.ts`). Recalcular a cor no cliente a partir do sinal
 *    inverteria a leitura em "Sem probabilidade", onde menos é melhor.
 */

export type TrendDirection = "positivo" | "negativo" | "neutro";

/** Indicador de CONTAGEM (empresas, contatos, negócios abertos, valor). */
export interface CountTrendDto {
  value: number;
  previous: number | null;
  deltaPct?: number;
  trend: TrendDirection;
  sparkline: number[];
}

/** Indicador de COMPLETUDE — o cartão mostra o percentual e ancora no absoluto. */
export interface CompletenessTrendDto {
  value: number;
  total: number;
  percent: number;
  previousPercent: number | null;
  deltaPts?: number;
  trend: TrendDirection;
  sparkline: number[];
}

export interface KpiDelta {
  text: string;
  trend: TrendDirection;
}

/**
 * `undefined` quando não há variação apurada — e é assim que o cartão fica **sem** a linha de
 * variação, em vez de mostrar "▲ 0%" em verde para um indicador que ninguém comparou com nada.
 */
export function deltaDeContagem(
  t: { deltaPct?: number; trend: TrendDirection } | undefined | null,
): KpiDelta | undefined {
  if (!t || t.deltaPct === undefined) return undefined;
  return { text: formatDeltaPct(t.deltaPct), trend: t.trend };
}

/** Pontos percentuais, porque o valor do cartão já é percentual. Ver o cabeçalho. */
export function deltaDeCompletude(
  t: { deltaPts?: number; trend: TrendDirection } | undefined | null,
): KpiDelta | undefined {
  if (!t || t.deltaPts === undefined) return undefined;
  return { text: formatDeltaPts(t.deltaPts), trend: t.trend };
}

/**
 * Série só quando ela existe. O backend já devolve `[]` para "não apurada" (regra de
 * `EMPTY_METRICS`: meia série é pior que série nenhuma); aqui isso vira `undefined`, que é o
 * que faz o `KpiCard` não desenhar nada — passar `[]` desenharia um `Sparkline` vazio no lugar.
 *
 * Defeito medido (dono, 13/10): o limite era `>= 2`, e dois pontos só traçam uma reta — não
 * é tendência, é um segmento de reta entre dois valores quaisquer, e o olho lê como "subindo"
 * ou "caindo" sem base. `>= 3` é o mínimo que ainda desenha uma FORMA (dois segmentos).
 */
export function serieOuNada(pontos: number[] | undefined): number[] | undefined {
  return pontos && pontos.length >= 3 ? pontos : undefined;
}
