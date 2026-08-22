/**
 * Fase 2 (doc 18 §2): única implementação real de `formatCurrencyBRL` do app — antes
 * havia 3 cópias (`pages/today/format.ts`, `pages/opportunities/format.ts`,
 * `pages/economic-groups/format.ts`) com o MESMO nome e comportamento DIVERGENTE: as duas
 * primeiras abreviavam valores grandes ("R$ 250mil"/"R$ 1,2M"), a de Grupos Econômicos
 * nunca abreviava ("R$ 250.000,00"). A versão abreviada já era a de fato usada por 6 das 9
 * telas que formatam moeda (Oportunidades, Pipeline, Produtos, Propostas, Relatórios, Meu
 * Dia) — adotada aqui como a única; Grupos Econômicos passa a usá-la também (mudança de
 * comportamento visível e deliberada: números grandes deixam de estourar o layout de
 * cartão/tabela ali, mesmo motivo que já valia nas outras telas).
 */
export function formatCurrencyBRL(value: number): string {
  if (value >= 1_000_000) {
    return `R$ ${(value / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}M`;
  }
  if (value >= 1_000) {
    return `R$ ${(value / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}mil`;
  }
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
/**
 * Dolar, para o consumo de IA. Existe separado de `formatCurrencyBRL` porque nao e so outra
 * moeda: e outra ORDEM DE GRANDEZA. Uma chamada de IA custa fracao de centavo (o ciclo medido
 * em 21/08/2026 fechou em US$ 0,00221 com 68 chamadas), e a regra que abrevia acima de mil —
 * util para valor de proposta — arredondaria o ciclo inteiro para "US$ 0,00", que na tela le
 * como "nao gastou nada".
 *
 * Por isso as casas variam com a magnitude: abaixo de US$ 1 mostra quatro, para o numero nao
 * colapsar; a partir dai duas, porque a quarta casa de um valor de dois digitos e ruido. E um
 * valor positivo que ainda assim arredondaria para zero e exibido como "< US$ 0,0001" — dizer
 * "muito pouco" e verdade, dizer "zero" nao e.
 *
 * `null`/`undefined` viram travessao: ausencia de dado nao e zero. E o mesmo principio que faz
 * a API devolver `null` no faturado quando o CMSaaS nao respondeu.
 */
export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "\u2014";
  const casas = Math.abs(value) < 1 ? 4 : 2;
  const arredondado = Number(value.toFixed(casas));
  if (value > 0 && arredondado === 0) return "< US$ 0,0001";
  return `US$ ${arredondado.toLocaleString("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  })}`;
}
