/**
 * Condição de automação em FRASE (D-9), para a que não cabe nos campos. O que está gravado continua
 * sendo o JSON do contrato (`{"field","op","value"}`, `all`/`any`).
 */
const OPERADOR_FRASE: Record<string, string> = {
  eq: "é igual a",
  neq: "é diferente de",
  gt: "é maior que",
  gte: "é maior ou igual a",
  lt: "é menor que",
  lte: "é menor ou igual a",
  contains: "contém",
  is_null: "está vazio",
  is_not_null: "está preenchido",
};

export type RotuloDeCampo = (campo: string) => string;
/** Nome de um valor de lista (pessoa, etapa, vertical); `undefined` = mostra o valor gravado. */
export type RotuloDeValor = (campo: string, valor: unknown) => string | undefined;

function valorEmTexto(valor: unknown): string {
  if (typeof valor === "boolean") return valor ? "Sim" : "Não";
  if (valor === null || valor === undefined) return "vazio";
  return `“${String(valor)}”`;
}

function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

/** `null` quando o formato não é reconhecido. */
export function condicaoEmFrase(
  condicao: unknown,
  rotuloDoCampo: RotuloDeCampo,
  rotuloDoValor?: RotuloDeValor,
): string | null {
  if (!ehObjeto(condicao)) return null;
  for (const [chave, conector] of [
    ["all", " e "],
    ["any", " ou "],
  ] as const) {
    const lista = condicao[chave];
    if (Array.isArray(lista)) {
      const partes = lista.map((item) => condicaoEmFrase(item, rotuloDoCampo, rotuloDoValor));
      if (partes.length === 0 || partes.some((parte) => parte === null)) return null;
      return partes.length === 1 ? partes[0]! : `(${partes.join(conector)})`;
    }
  }
  const { field, op, value } = condicao;
  if (typeof field !== "string" || typeof op !== "string" || !(op in OPERADOR_FRASE)) return null;
  const operador = OPERADOR_FRASE[op]!;
  const campo = rotuloDoCampo(field);
  return op === "is_null" || op === "is_not_null"
    ? `${campo} ${operador}`
    : `${campo} ${operador} ${valorEmTexto(rotuloDoValor?.(field, value) ?? value)}`;
}
