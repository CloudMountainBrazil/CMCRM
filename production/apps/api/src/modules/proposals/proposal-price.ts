/**
 * R2-07: a proposta que veio do CMPCP tem preço? Só técnica não tem; total 0 SEM item também não
 * (é o que o CMPCP manda quando não há linha). Zero de verdade é o que vem com item.
 */
export function propostaSemPreco(
  tipo: string | null | undefined,
  total: number,
  itens: number,
): boolean {
  return tipo === "technical" || (total === 0 && itens === 0);
}
