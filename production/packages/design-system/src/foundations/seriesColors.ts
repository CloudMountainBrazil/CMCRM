/**
 * **Ordem de consumo da paleta de séries** — doc 21 §Fase 1 (cor e escala nos painéis).
 *
 * `--chart-1..6` (tokens.css) é a paleta; ESTA constante é a ORDEM em que uma série depois da
 * outra pega uma cor dela. As duas coisas são diferentes, e é a segunda que estava errada.
 *
 * `LineChart`/`BarChart` atribuíam cor por posição (`--chart-${index + 1}`), então as duas
 * PRIMEIRAS séries de qualquer gráfico saíam sempre em `--chart-1` (azul, `#136be7`) e
 * `--chart-2` (roxo, `#8d47f0`). Esse par mede ΔE 14,9 para visão normal e **2,0** para
 * deuteranopia — os dois abaixo do piso, e o segundo é indistinguível na prática. Numa linha ou
 * numa barra agrupada a cor é a ÚNICA chave que liga a série à legenda: não há rótulo colado ao
 * traço para desempatar. O gráfico mais comum do produto ("Evolução no tempo", em Relatórios)
 * abre com exatamente duas ou três séries.
 *
 * A correção é de ordem, não de valor: `1 → 4 → 5 → 2 → 6 → 3` mantém a paleta intacta e só
 * adia o encontro entre o azul e o roxo para a 4ª série — quando um gráfico já tem série
 * demais para se apoiar em cor sozinha de qualquer jeito. Os dois primeiros pares passam a ser
 * azul→magenta (`--chart-4`) e azul→oliva (`--chart-5`), separados tanto em matiz quanto em
 * luminosidade, inclusive sob deuteranopia e protanopia.
 *
 * **Nenhum valor de `tokens.css` muda**, e o funil fica de fora por decisão do dono: o
 * `PipelineFunnelChart` consome `--chart-1..6` em ordem, por estágio, e cada estágio já carrega
 * rótulo, valor e pílula de percentual — lá a cor reforça identidade, não a carrega, e a paleta
 * em sequência é o que dá personalidade ao painel. Ele tem a própria constante
 * (`PIPELINE_FUNNEL_COLORS`, em `FunnelChart.tsx`) justamente para não ser arrastado por esta.
 */
export const SERIES_COLOR_ORDER = [
  "var(--chart-1)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-2)",
  "var(--chart-6)",
  "var(--chart-3)",
] as const;

/**
 * Cor da n-ésima série, dando a volta na paleta quando as séries passam de seis. Ponto único:
 * `LineChart` e `BarChart` chamam esta função tanto no wrapper de domínio quanto no fallback do
 * primitivo — eram quatro lugares com a mesma sequência escrita à mão, e foi assim que a ordem
 * errada existiu em dobro.
 */
export function corDaSerie(index: number): string {
  return SERIES_COLOR_ORDER[index % SERIES_COLOR_ORDER.length]!;
}
