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
 *
 * U-CRMB-03 (QA F2, 08/11/2026, CMCRM-034): o limiar de abreviação era 1.000 com 0 casa —
 * R$ 2.400,80 (uma proposta real, não um "milhar redondo") virava "R$ 2mil", perdendo os
 * R$ 400,80 de diferença. Limiar sobe para 10.000 (valor abaixo disso continua por extenso,
 * com centavos) e a abreviação ganha 1 casa decimal + espaço antes de "mil", para quem
 * cruzar o novo limiar não perder a mesma granularidade.
 */
export function formatCurrencyBRL(
  value: number | null | undefined,
  currency: string | null | undefined = "BRL",
): string {
  // Sem valor (ou número inválido, ex.: `Number(undefined)`) não é "R$ NaN" nem "R$ 0,00".
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  // CRM-FINAL3: moeda da proposta/oportunidade (ISO 4217). BRL abrevia; as demais saem por
  // extenso com o símbolo certo (US$ 1.800,00), sem abreviar.
  const moeda = (currency ?? "BRL").toUpperCase();
  if (moeda !== "BRL") {
    try {
      return value.toLocaleString("pt-BR", { style: "currency", currency: moeda });
    } catch {
      return `${moeda} ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
  }
  // 999.999 arredonda para "1.000 mil": a partir daí já é milhão.
  if (value >= 999_950) {
    return `R$ ${(value / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} mi`;
  }
  if (value >= 10_000) {
    return `R$ ${(value / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  }
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
/**
 * O MESMO dinheiro, sem abreviar — e existe separado pelo mesmo motivo que `formatUsd` existe:
 * não é outra moeda, é outro PROPÓSITO.
 *
 * `formatCurrencyBRL` abrevia porque serve a valor de proposta em cartão e tabela, onde a ordem de
 * grandeza é a informação e o número grande estoura o layout. A trilha de valor (F4 do doc 16, D21)
 * mostra a MUDANÇA: "de quanto para quanto". Abreviada, uma correção de R$ 100.400 para R$ 100.900
 * apareceria como "R$ 100mil → R$ 100mil" — uma linha que registra uma mudança e não mostra
 * mudança nenhuma, que é o oposto do que a trilha existe para fazer.
 */
export function formatCurrencyExactBRL(value: number, currency: string = "BRL"): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: currency.toUpperCase() });
}

/**
 * Dolar, para o consumo de IA. Existe separado de `formatCurrencyBRL` porque nao e so outra
 * moeda: e outro PROPOSITO. `formatCurrencyBRL` abrevia ("R$ 250mil") porque serve a valor de
 * proposta, onde a ordem de grandeza e a informacao. Aqui o numero e a base de conferencia da
 * FATURA: o cliente paga o que a plataforma cobrou, entao a tela nao pode mostrar um valor
 * diferente do cobrado, nem por um decimo de centavo.
 *
 * Por isso nao ha arredondamento por magnitude. Uma versao anterior mostrava quatro casas
 * abaixo de US$ 1 e duas acima — com isso o ciclo real de `0.00221` ja aparecia como
 * "US$ 0,0022" (perdendo a ultima casa na tela feita para conferir cobranca), e um ciclo de
 * `47.8231` viraria "US$ 47,82", divergindo 0,0031 da fatura sem nenhum aviso.
 *
 * A regra agora e: minimo de 2 casas (para dinheiro parecer dinheiro) e ate 6 (a precisao com
 * que o consumo de IA e contabilizado), sem cortar nada que o valor tenha. Valor positivo que
 * ainda assim arredondaria para zero vira "< US$ 0,000001" — dizer "muito pouco" e verdade,
 * dizer "zero" nao e.
 *
 * `null`/`undefined` viram travessao: ausencia de dado nao e zero. E o mesmo principio que faz
 * a API devolver `null` no faturado quando o CMSaaS nao respondeu.
 */
const CASAS_MAXIMAS_DE_FATURA = 6;

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "\u2014";
  const arredondado = Number(value.toFixed(CASAS_MAXIMAS_DE_FATURA));
  // espaço não separável: "US$" e o número nunca quebram em duas linhas no celular
  if (value > 0 && arredondado === 0) return "<\u00a0US$\u00a00,000001";
  return `US$\u00a0${arredondado.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: CASAS_MAXIMAS_DE_FATURA,
  })}`;
}

/** CRM-FINAL4: um total por moeda ("R$ 50 mil · US$ 1.800,00"). Sem câmbio no produto, moedas nunca se somam. */
export type TotaisPorMoeda = Record<string, number>;

export function somarPorMoeda<T>(
  linhas: readonly T[],
  valorDe: (linha: T) => number,
  moedaDe: (linha: T) => string | null | undefined,
): TotaisPorMoeda {
  const acc: TotaisPorMoeda = {};
  for (const linha of linhas) {
    const moeda = (moedaDe(linha) ?? "BRL").toUpperCase();
    acc[moeda] = (acc[moeda] ?? 0) + valorDe(linha);
  }
  return acc;
}

export function formatarTotaisPorMoeda(
  totais: TotaisPorMoeda | null | undefined,
  /** Sem totais por moeda (resposta antiga), o número único é BRL. */
  emBRL = 0,
): string {
  const entradas = Object.entries(totais ?? {}).filter(([, valor]) => valor !== 0);
  if (entradas.length === 0) return formatCurrencyBRL(totais ? 0 : emBRL);
  entradas.sort(([a], [b]) => (a === "BRL" ? -1 : b === "BRL" ? 1 : a.localeCompare(b)));
  return entradas.map(([moeda, valor]) => formatCurrencyBRL(valor, moeda)).join(" · ");
}
