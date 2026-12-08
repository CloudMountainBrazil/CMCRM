/**
 * CRM-FINAL4: o produto NÃO tem conversão de câmbio (nem taxa configurada, nem serviço de
 * cotação) e a oportunidade carrega a própria moeda (`opportunities.currency`). Somar `value` de
 * moedas diferentes produz um número sem unidade ("R$ 1.800" para um negócio de US$ 1.800).
 *
 * Regra única de TODO total/KPI/soma de valor de oportunidade:
 *  - o total vem POR MOEDA (`totaisPorMoeda`) e a tela mostra uma linha por moeda, nunca a soma;
 *  - os campos numéricos antigos (gráficos, setas, razões, metas em R$) somam SÓ a moeda de
 *    referência (`somaNaMoedaBase`, BRL) — nunca duas moedas juntas.
 */
export const MOEDA_BASE = "BRL";

export interface ComValor {
  value?: number | string | null;
  currency?: string | null;
}

export function moedaDe(o: { currency?: string | null }): string {
  return (o.currency ?? MOEDA_BASE).trim().toUpperCase() || MOEDA_BASE;
}

/** Valor da linha se (e só se) ela está na moeda de referência; zero nas demais. */
export function valorNaMoedaBase(o: ComValor): number {
  return moedaDe(o) === MOEDA_BASE ? Number(o.value ?? 0) : 0;
}

export function somaNaMoedaBase(rows: readonly ComValor[]): number {
  return rows.reduce((total, o) => total + valorNaMoedaBase(o), 0);
}

/** `{ BRL: 50000, USD: 1800 }` — um total por moeda, na ordem de maior valor. */
export function totaisPorMoeda<T extends ComValor>(
  rows: readonly T[],
  peso: (o: T) => number = () => 1,
): Record<string, number> {
  const acc = new Map<string, number>();
  for (const o of rows) {
    const moeda = moedaDe(o);
    acc.set(moeda, (acc.get(moeda) ?? 0) + Number(o.value ?? 0) * peso(o));
  }
  return Object.fromEntries([...acc.entries()].sort((a, b) => b[1] - a[1]));
}
