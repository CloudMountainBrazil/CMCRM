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

/** Campo de quantidade inteira: "1.000" é mil; "0,5" é recusado, nunca arredondado. */
export function lerInteiro(texto: string): number {
  const numero = lerNumero(texto);
  return Number.isInteger(numero) ? numero : Number.NaN;
}

/** Número guardado → texto do campo, com vírgula: sem ela, 2.375 seria relido como milhar. */
export function escreverNumero(valor: number | string | null | undefined): string {
  if (valor === null || valor === undefined || valor === "") return "";
  return typeof valor === "number" ? String(valor).replace(".", ",") : valor;
}

/** O aviso que o campo mostra quando o que foi digitado não pode ser gravado como está. */
export function avisoDoNumero(texto: string, inteiro = false): string | null {
  const numero = lerNumero(texto);
  if (Number.isNaN(numero)) return "Número inválido. Use o formato 1.234,56.";
  if (inteiro && !Number.isInteger(numero)) return "Use um número inteiro, sem casas decimais.";
  return null;
}
