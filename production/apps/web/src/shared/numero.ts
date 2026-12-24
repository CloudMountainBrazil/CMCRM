/**
 * Número digitado em pt-BR: `1.234,56`, `1234,56`, `1.500` (mil e quinhentos) e `R$ 10,00`.
 * O ponto seguido de um ou dois dígitos (`1234.56`, valor vindo da API) continua decimal.
 * Em branco vale 0, como `Number("")`; o que não for número vira `NaN` para a tela recusar.
 */
export function lerNumero(texto: string): number {
  const limpo = texto.trim().replace(/^R\$\s*/, "");
  if (limpo === "") return 0;
  if (/^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(limpo)) {
    return Number(limpo.replaceAll(".", "").replace(",", "."));
  }
  if (/^-?\d+([.,]\d+)?$/.test(limpo)) return Number(limpo.replace(",", "."));
  return Number.NaN;
}
