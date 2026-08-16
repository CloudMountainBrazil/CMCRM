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
