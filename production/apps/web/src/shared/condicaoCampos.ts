/*
 * Condição de automação em blocos. O contrato gravado não muda: `{field,op,value}` ou
 * `{all|any:[...]}`, aninhável (API, `automation-condition.ts`). O avaliador compara com igualdade
 * estrita, então o tipo do valor gravado precisa ser o do campo (número, sim/não ou texto).
 */
import { escreverNumero, lerInteiro, lerNumero } from "./numero.js";
export type TipoDeCampo =
  "texto" | "numero" | "dinheiro" | "percentual" | "data" | "logico" | "lista";

export interface Opcao {
  value: string;
  label: string;
}

export interface CampoDeCondicao {
  field: string;
  label: string;
  tipo: TipoDeCampo;
  /** Assunto, na lista de "+ Condição". */
  grupo: string;
  /** Artigo do rótulo na frase da regra ("a vertical", "o valor"). */
  artigo: "o" | "a";
  opcoes?: Opcao[];
}

export interface Condicao {
  id: string;
  tipo: "condicao";
  field: string;
  op: string;
  value: string;
}

export interface Grupo {
  id: string;
  tipo: "grupo";
  combinador: "all" | "any";
  filhos: No[];
}

export type No = Condicao | Grupo;

/** Datas que andam: calculadas no disparo, no fuso da empresa. */
const COM_DIAS = ["next_days", "older_than_days"];
const SEM_VALOR = ["is_null", "is_not_null", "today", "this_week", "this_month"];
export const pedeDias = (op: string): boolean => COM_DIAS.includes(op);
export const MAXIMO_DE_DIAS = 3650;

const VAZIOS: Opcao[] = [
  { value: "is_null", label: "está vazio" },
  { value: "is_not_null", label: "está preenchido" },
];
const IGUALDADE: Opcao[] = [
  { value: "eq", label: "é" },
  { value: "neq", label: "não é" },
];
const QUANTIDADE: Opcao[] = [
  { value: "eq", label: "é igual a" },
  { value: "neq", label: "é diferente de" },
  { value: "gt", label: "é maior que" },
  { value: "gte", label: "é no mínimo" },
  { value: "lt", label: "é menor que" },
  { value: "lte", label: "é no máximo" },
  ...VAZIOS,
];

export const OPERADORES: Record<TipoDeCampo, Opcao[]> = {
  texto: [{ value: "contains", label: "contém" }, ...IGUALDADE, ...VAZIOS],
  numero: QUANTIDADE,
  dinheiro: QUANTIDADE,
  percentual: QUANTIDADE,
  data: [
    { value: "eq", label: "é no dia" },
    { value: "next_days", label: "é nos próximos" },
    { value: "older_than_days", label: "foi há mais de" },
    { value: "today", label: "é hoje" },
    { value: "this_week", label: "é nesta semana" },
    { value: "this_month", label: "é neste mês" },
    { value: "neq", label: "não é no dia" },
    { value: "gt", label: "é depois de" },
    { value: "gte", label: "é a partir de" },
    { value: "lt", label: "é antes de" },
    { value: "lte", label: "é até" },
    ...VAZIOS,
  ],
  logico: [...IGUALDADE, ...VAZIOS],
  lista: [...IGUALDADE, ...VAZIOS],
};

const TIPO_GRAVADO: Partial<Record<TipoDeCampo, "number" | "boolean">> = {
  numero: "number",
  dinheiro: "number",
  percentual: "number",
  logico: "boolean",
};

export const pedeValor = (op: string): boolean => !SEM_VALOR.includes(op);

export const tipoGravado = (tipo: TipoDeCampo, op: string) =>
  pedeDias(op) ? "number" : TIPO_GRAVADO[tipo];

/** Troca a comparação; data e quantidade de dias não se aproveitam uma da outra. */
export function comOperador(condicao: Condicao, op: string): Condicao {
  const mesmoValor = pedeDias(condicao.op) === pedeDias(op) && pedeValor(op);
  return { ...condicao, op, value: mesmoValor ? condicao.value : "" };
}

let sequencia = 0;
const novoId = () => `bloco-${++sequencia}`;

export function novaCondicao(campo: CampoDeCondicao): Condicao {
  return {
    id: novoId(),
    tipo: "condicao",
    field: campo.field,
    op: OPERADORES[campo.tipo][0]!.value,
    value: "",
  };
}

export function novoGrupo(combinador: Grupo["combinador"] = "all", filhos: No[] = []): Grupo {
  return { id: novoId(), tipo: "grupo", combinador, filhos };
}

function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function lerNo(gravado: unknown, campos: CampoDeCondicao[]): No | null {
  if (!ehObjeto(gravado)) return null;
  for (const combinador of ["all", "any"] as const) {
    if (!(combinador in gravado)) continue;
    const lista = gravado[combinador];
    if (!Array.isArray(lista) || lista.length === 0 || Object.keys(gravado).length > 1) return null;
    const filhos = lista.map((item) => lerNo(item, campos));
    return filhos.some((f) => f === null) ? null : novoGrupo(combinador, filhos as No[]);
  }
  const { field, op, value } = gravado;
  const campo = campos.find((c) => c.field === field);
  if (!campo || typeof op !== "string") return null;
  if (!OPERADORES[campo.tipo].some((o) => o.value === op)) return null;
  const base = { ...novaCondicao(campo), op };
  if (!pedeValor(op)) return base;
  if (typeof value !== (tipoGravado(campo.tipo, op) ?? "string") || value === "") return null;
  return { ...base, value: typeof value === "number" ? escreverNumero(value) : String(value) };
}

/**
 * Condição gravada → grupo raiz. `null` quando ela não cabe nos blocos (campo ou operador fora do
 * catálogo, valor de outro tipo): a tela mostra o texto e preserva o original.
 */
export function lerCondicao(gravado: unknown, campos: CampoDeCondicao[]): Grupo | null {
  if (gravado === null || gravado === undefined) return novoGrupo();
  const no = lerNo(gravado, campos);
  if (!no) return null;
  return no.tipo === "grupo" ? no : novoGrupo("all", [no]);
}

/** O que há de errado no valor digitado; `null` quando serve. */
function faltaNoValor(texto: string, campo: CampoDeCondicao, no: Condicao): string | null {
  if (pedeDias(no.op)) {
    const dias = lerInteiro(texto);
    return dias >= 0 && dias <= MAXIMO_DE_DIAS ? null : `Informe de 0 a ${MAXIMO_DE_DIAS} dias.`;
  }
  if (TIPO_GRAVADO[campo.tipo] === "number") {
    const numero = lerNumero(texto);
    if (Number.isNaN(numero)) return "O valor precisa ser um número.";
    if (campo.tipo === "percentual" && (numero < 0 || numero > 100)) {
      return "O percentual vai de 0 a 100.";
    }
  }
  return null;
}

/** O que falta no bloco; `null` quando está completo. */
export function faltaNoBloco(no: No, campos: CampoDeCondicao[]): string | null {
  if (no.tipo === "grupo") return no.filhos.length === 0 ? "Ponha uma condição no grupo." : null;
  const campo = campos.find((c) => c.field === no.field);
  if (!campo) return "Escolha o campo.";
  if (!pedeValor(no.op)) return null;
  const texto = no.value.trim();
  if (!texto) return campo.tipo === "lista" ? "Escolha o valor." : "Preencha o valor.";
  return faltaNoValor(texto, campo, no);
}

function gravarNo(no: No, campos: CampoDeCondicao[]): Record<string, unknown> {
  if (no.tipo === "grupo") return { [no.combinador]: no.filhos.map((f) => gravarNo(f, campos)) };
  if (!pedeValor(no.op)) return { field: no.field, op: no.op };
  const tipo = campos.find((c) => c.field === no.field)?.tipo ?? "texto";
  let value: string | number | boolean = no.value;
  if (tipoGravado(tipo, no.op) === "number") value = lerNumero(no.value);
  else if (tipo === "logico") value = no.value === "true";
  return { field: no.field, op: no.op, value };
}

/** Grupo raiz → o que se grava. `null` = sem condição. */
export function gravarCondicao(
  raiz: Grupo,
  campos: CampoDeCondicao[],
): Record<string, unknown> | null {
  const [primeiro] = raiz.filhos;
  if (!primeiro) return null;
  if (raiz.filhos.length === 1 && primeiro.tipo === "condicao") return gravarNo(primeiro, campos);
  return gravarNo(raiz, campos);
}

/** Todos os blocos (sem a raiz) que ainda impedem salvar. */
export function faltasDaCondicao(raiz: Grupo, campos: CampoDeCondicao[]): string[] {
  return raiz.filhos.flatMap((no) => {
    const falta = faltaNoBloco(no, campos);
    const dentro = no.tipo === "grupo" ? faltasDaCondicao(no, campos) : [];
    return falta ? [falta, ...dentro] : dentro;
  });
}

/* ---- operações na árvore (imutáveis) ---- */

/** Troca o nó de id `alvo`; `null` remove. */
export function trocarNo(raiz: Grupo, alvo: string, troca: (no: No) => No | null): Grupo {
  if (raiz.id === alvo) return (troca(raiz) as Grupo | null) ?? raiz;
  return {
    ...raiz,
    filhos: raiz.filhos.flatMap((no): No[] => {
      if (no.id === alvo) {
        const novo = troca(no);
        return novo ? [novo] : [];
      }
      return [no.tipo === "grupo" ? trocarNo(no, alvo, troca) : no];
    }),
  };
}

function copiar(no: No): No {
  return no.tipo === "grupo"
    ? novoGrupo(no.combinador, no.filhos.map(copiar))
    : { ...no, id: novoId() };
}

function paiDe(raiz: Grupo, id: string): Grupo | null {
  if (raiz.filhos.some((f) => f.id === id)) return raiz;
  for (const filho of raiz.filhos) {
    if (filho.tipo !== "grupo") continue;
    const achado = paiDe(filho, id);
    if (achado) return achado;
  }
  return null;
}

const comFilhos = (raiz: Grupo, id: string, filhos: No[]): Grupo =>
  trocarNo(raiz, id, (no) => ({ ...(no as Grupo), filhos }));

export function duplicarNo(raiz: Grupo, id: string): Grupo {
  const pai = paiDe(raiz, id);
  if (!pai) return raiz;
  const filhos = pai.filhos.flatMap((f) => (f.id === id ? [f, copiar(f)] : [f]));
  return comFilhos(raiz, pai.id, filhos);
}

export type Movimento = "subir" | "descer" | "entrar" | "sair";

/** Para onde os botões levam o bloco; `null` quando o movimento não existe. */
export function moverNo(raiz: Grupo, id: string, movimento: Movimento): Grupo | null {
  const pai = paiDe(raiz, id);
  if (!pai) return null;
  const indice = pai.filhos.findIndex((f) => f.id === id);
  const no = pai.filhos[indice]!;
  if (movimento === "subir" || movimento === "descer") {
    const destino = movimento === "subir" ? indice - 1 : indice + 1;
    if (destino < 0 || destino >= pai.filhos.length) return null;
    const filhos = [...pai.filhos];
    [filhos[indice], filhos[destino]] = [filhos[destino]!, filhos[indice]!];
    return comFilhos(raiz, pai.id, filhos);
  }
  if (movimento === "entrar") {
    const grupo = [pai.filhos[indice - 1], pai.filhos[indice + 1]].find((f) => f?.tipo === "grupo");
    return grupo ? moverPara(raiz, id, grupo.id) : null;
  }
  const avo = paiDe(raiz, pai.id);
  if (!avo) return null;
  const sem = trocarNo(raiz, id, () => null);
  const irmaos = paiDe(sem, pai.id)!.filhos.flatMap((f) => (f.id === pai.id ? [f, no] : [f]));
  return comFilhos(sem, avo.id, irmaos);
}

function achar(no: No, id: string): No | null {
  if (no.id === id) return no;
  if (no.tipo !== "grupo") return null;
  for (const filho of no.filhos) {
    const achado = achar(filho, id);
    if (achado) return achado;
  }
  return null;
}

/** Arrastar: antes do bloco `alvo`, ou no fim do grupo quando `alvo` é um grupo e `noFim`. */
export function moverPara(raiz: Grupo, id: string, alvo: string, noFim = true): Grupo {
  const no = achar(raiz, id);
  if (!no || id === alvo || achar(no, alvo)) return raiz;
  const sem = trocarNo(raiz, id, () => null);
  if (noFim) {
    return trocarNo(sem, alvo, (g) =>
      g.tipo === "grupo" ? { ...g, filhos: [...g.filhos, no] } : g,
    );
  }
  const pai = paiDe(sem, alvo);
  if (!pai) return raiz;
  const filhos = pai.filhos.flatMap((f) => (f.id === alvo ? [no, f] : [f]));
  return comFilhos(sem, pai.id, filhos);
}
