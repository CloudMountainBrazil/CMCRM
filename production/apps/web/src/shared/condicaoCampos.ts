/*
 * Condição de automação em campos. O contrato gravado não muda: `{field,op,value}` ou
 * `{all|any:[...]}` (API, `automation-condition.ts`). O avaliador compara com igualdade estrita,
 * então o tipo do valor gravado precisa ser o do campo (número, sim/não ou texto).
 */
export type TipoDeCampo = "texto" | "numero" | "data" | "logico" | "lista";

export interface Opcao {
  value: string;
  label: string;
}

export interface CampoDeCondicao {
  field: string;
  label: string;
  tipo: TipoDeCampo;
  opcoes?: Opcao[];
}

export interface LinhaDeCondicao {
  field: string;
  op: string;
  value: string;
  tipo: TipoDeCampo;
}

export interface CondicaoEmCampos {
  combinador: "all" | "any";
  linhas: LinhaDeCondicao[];
}

const VAZIOS: Opcao[] = [
  { value: "is_null", label: "está vazio" },
  { value: "is_not_null", label: "está preenchido" },
];
const IGUALDADE: Opcao[] = [
  { value: "eq", label: "é igual a" },
  { value: "neq", label: "é diferente de" },
];
const ORDEM: Opcao[] = [
  { value: "gt", label: "é maior que" },
  { value: "gte", label: "é maior ou igual a" },
  { value: "lt", label: "é menor que" },
  { value: "lte", label: "é menor ou igual a" },
];

export const OPERADORES: Record<TipoDeCampo, Opcao[]> = {
  texto: [...IGUALDADE, { value: "contains", label: "contém" }, ...VAZIOS],
  numero: [...IGUALDADE, ...ORDEM, ...VAZIOS],
  data: [...IGUALDADE, ...ORDEM, ...VAZIOS],
  logico: [...IGUALDADE, ...VAZIOS],
  lista: [...IGUALDADE, ...VAZIOS],
};

const TIPO_GRAVADO: Partial<Record<TipoDeCampo, string>> = { numero: "number", logico: "boolean" };

export const pedeValor = (op: string): boolean => op !== "is_null" && op !== "is_not_null";

function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function paraLinha(clausula: unknown, campos: CampoDeCondicao[]): LinhaDeCondicao | null {
  if (!ehObjeto(clausula)) return null;
  const { field, op, value } = clausula;
  const campo = campos.find((c) => c.field === field);
  if (!campo || typeof op !== "string") return null;
  if (!OPERADORES[campo.tipo].some((o) => o.value === op)) return null;
  const base = { field: campo.field, op, tipo: campo.tipo };
  if (!pedeValor(op)) return { ...base, value: "" };
  if (typeof value !== (TIPO_GRAVADO[campo.tipo] ?? "string") || value === "") return null;
  return { ...base, value: String(value) };
}

/**
 * `null` quando a condição gravada não cabe nos campos (grupos aninhados, campo ou operador
 * fora do catálogo, valor de outro tipo): a tela mostra o texto e preserva o original.
 */
export function condicaoParaCampos(
  condicao: unknown,
  campos: CampoDeCondicao[],
): CondicaoEmCampos | null {
  if (condicao === null || condicao === undefined) return { combinador: "all", linhas: [] };
  if (!ehObjeto(condicao)) return null;
  const combinador = Array.isArray(condicao.any) ? "any" : "all";
  const grupo = condicao[combinador];
  const clausulas = Array.isArray(grupo) ? grupo : [condicao];
  const linhas = clausulas.map((c) => paraLinha(c, campos));
  if (linhas.length === 0 || linhas.some((linha) => linha === null)) return null;
  return { combinador, linhas: linhas as LinhaDeCondicao[] };
}

/** `null` = sem condição. Lança com a mensagem para a tela quando uma linha está incompleta. */
export function camposParaCondicao({
  combinador,
  linhas,
}: CondicaoEmCampos): Record<string, unknown> | null {
  const clausulas = linhas.map((linha, indice) => {
    const numero = `da condição ${indice + 1}`;
    if (!linha.field) throw new Error(`Escolha o campo ${numero}.`);
    if (!pedeValor(linha.op)) return { field: linha.field, op: linha.op };
    const texto = linha.value.trim();
    if (!texto) throw new Error(`Preencha o valor ${numero}.`);
    let value: string | number | boolean = linha.value;
    if (linha.tipo === "numero") {
      value = Number(texto.replace(",", "."));
      if (!Number.isFinite(value)) throw new Error(`O valor ${numero} precisa ser um número.`);
    } else if (linha.tipo === "logico") {
      value = texto === "true";
    }
    return { field: linha.field, op: linha.op, value };
  });
  if (clausulas.length === 0) return null;
  return clausulas.length === 1 ? clausulas[0]! : { [combinador]: clausulas };
}
