/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Avaliador puro de condição de
 * automação — sem I/O, sem banco: recebe o `snapshot` já montado por quem chama (o gancho de
 * disparo, onda 3; nos testes desta onda, montado à mão) com os campos nativos da entidade E
 * os campos personalizados, estes sob a chave `custom:<field_definition_id>` — mesma convenção
 * de nome usada em `report-metrics.ts` para a dimensão de relatório, de propósito: os dois
 * lugares do produto que precisam apontar "este campo personalizado" usam o mesmo formato de
 * string.
 *
 * Não há percurso de banco aqui — `field` só indexa o objeto `snapshot` em memória, nunca
 * monta SQL/identificador. O que PRECISA de validação contra a organização (nunca confiar no
 * texto que o admin digitou) é feito em `validateAutomationCondition`, chamado por
 * `AutomationRulesService` ao salvar a regra, não aqui.
 */

export const AUTOMATION_CONDITION_OPS = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "is_null",
  "is_not_null",
  // datas que andam: calculadas no disparo, no fuso da empresa
  "next_days",
  "older_than_days",
  "today",
  "this_week",
  "this_month",
] as const;
export type AutomationConditionOp = (typeof AUTOMATION_CONDITION_OPS)[number];

export interface AutomationConditionClause {
  field: string;
  op: AutomationConditionOp;
  value?: string | number | boolean | null;
}

export interface AutomationConditionAll {
  all: AutomationCondition[];
}

export interface AutomationConditionAny {
  any: AutomationCondition[];
}

export type AutomationCondition =
  AutomationConditionAll | AutomationConditionAny | AutomationConditionClause;

export const CUSTOM_FIELD_CONDITION_FIELD_PATTERN = /^custom:([0-9a-fA-F-]{36})$/;

export function isCustomFieldConditionField(field: string): string | null {
  const match = CUSTOM_FIELD_CONDITION_FIELD_PATTERN.exec(field);
  return match ? match[1]! : null;
}

function isClause(condition: AutomationCondition): condition is AutomationConditionClause {
  return "field" in condition && "op" in condition;
}

/** O dia ("AAAA-MM-DD") de um instante no fuso da empresa. */
export function diaNoFuso(instante: Date, fuso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instante);
}

export const somarDias = (dia: string, dias: number): string =>
  new Date(Date.parse(`${dia}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);

export const MAXIMO_DE_DIAS = 3650;

function evaluateRelativeDate(
  clause: AutomationConditionClause,
  actual: unknown,
  hoje: string,
): boolean {
  if (typeof actual !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(actual)) return false;
  const dia = actual.slice(0, 10);
  switch (clause.op) {
    case "today":
      return dia === hoje;
    case "this_month":
      return dia.slice(0, 7) === hoje.slice(0, 7);
    case "this_week": {
      // semana de segunda a domingo
      const segunda = somarDias(hoje, -((new Date(`${hoje}T00:00:00Z`).getUTCDay() + 6) % 7));
      return dia >= segunda && dia <= somarDias(segunda, 6);
    }
    case "next_days":
      return dia >= hoje && dia <= somarDias(hoje, Number(clause.value));
    default:
      return dia < somarDias(hoje, -Number(clause.value));
  }
}

function evaluateClause(
  clause: AutomationConditionClause,
  snapshot: Record<string, unknown>,
  hoje: string,
): boolean {
  const actual = snapshot[clause.field];
  switch (clause.op) {
    case "next_days":
    case "older_than_days":
    case "today":
    case "this_week":
    case "this_month":
      return evaluateRelativeDate(clause, actual, hoje);
    case "is_null":
      return actual === null || actual === undefined;
    case "is_not_null":
      return actual !== null && actual !== undefined;
    case "eq":
      return actual === clause.value;
    case "neq":
      return actual !== clause.value;
    case "contains":
      return typeof actual === "string" && typeof clause.value === "string"
        ? actual.toLowerCase().includes(clause.value.toLowerCase())
        : false;
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (typeof clause.value !== "number" && typeof clause.value !== "string") return false;
      const left = toComparable(actual);
      const right = toComparable(clause.value);
      if (left === null || right === null) return false;
      if (clause.op === "gt") return left > right;
      if (clause.op === "gte") return left >= right;
      if (clause.op === "lt") return left < right;
      return left <= right;
    }
    default:
      return false;
  }
}

function toComparable(value: unknown): number | string | null {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return null;
  if (typeof value === "string") {
    const asNumber = Number(value);
    if (!Number.isNaN(asNumber) && value.trim() !== "") return asNumber;
    return value;
  }
  return null;
}

/** `null`/`undefined` = sem condição — sempre dispara (mesmo raciocínio de "nenhum filtro aplicado"). */
export function evaluateAutomationCondition(
  condition: AutomationCondition | null | undefined,
  snapshot: Record<string, unknown>,
  /** Dia do disparo no fuso da empresa (`diaNoFuso`); só as datas que andam o usam. */
  hoje: string = diaNoFuso(new Date(), "America/Sao_Paulo"),
): boolean {
  if (condition === null || condition === undefined) return true;
  if ("all" in condition) {
    return condition.all.every((inner) => evaluateAutomationCondition(inner, snapshot, hoje));
  }
  if ("any" in condition) {
    return condition.any.some((inner) => evaluateAutomationCondition(inner, snapshot, hoje));
  }
  if (isClause(condition)) {
    return evaluateClause(condition, snapshot, hoje);
  }
  return false;
}

/**
 * Percorre a árvore e devolve todo `field_definition_id` referenciado por `custom:<id>` —
 * usado por `AutomationRulesService` para checar, de uma vez, que todos pertencem à
 * organização E à `entity_type` da regra antes de salvar.
 */
export function collectCustomFieldConditionIds(
  condition: AutomationCondition | null | undefined,
): string[] {
  if (condition === null || condition === undefined) return [];
  if ("all" in condition) return condition.all.flatMap(collectCustomFieldConditionIds);
  if ("any" in condition) return condition.any.flatMap(collectCustomFieldConditionIds);
  if (isClause(condition)) {
    const id = isCustomFieldConditionField(condition.field);
    return id ? [id] : [];
  }
  return [];
}

export interface ResultadoDaCondicao {
  passou: boolean;
  /** Só na cláusula: o que o registro tem hoje no campo. */
  valor?: unknown;
  filhos?: ResultadoDaCondicao[];
}

/** O mesmo avaliador, nó a nó — alimenta o "testar com um registro" da tela. */
export function avaliarPorNo(
  condition: AutomationCondition,
  snapshot: Record<string, unknown>,
  hoje?: string,
): ResultadoDaCondicao {
  const passou = evaluateAutomationCondition(condition, snapshot, hoje);
  if ("all" in condition) {
    return { passou, filhos: condition.all.map((c) => avaliarPorNo(c, snapshot, hoje)) };
  }
  if ("any" in condition) {
    return { passou, filhos: condition.any.map((c) => avaliarPorNo(c, snapshot, hoje)) };
  }
  return { passou, valor: snapshot[condition.field] ?? null };
}

const diasValidos = (dias: unknown): boolean =>
  Number.isInteger(dias) && (dias as number) >= 0 && (dias as number) <= MAXIMO_DE_DIAS;

/** `false` para árvore que o avaliador não sabe ler (grupo sem lista, operador desconhecido). */
export function condicaoBemFormada(condition: unknown): boolean {
  if (typeof condition !== "object" || condition === null || Array.isArray(condition)) return false;
  const no = condition as Record<string, unknown>;
  for (const chave of ["all", "any"]) {
    if (chave in no) {
      const filhos = no[chave];
      return Array.isArray(filhos) && filhos.every(condicaoBemFormada);
    }
  }
  if ((no.op === "next_days" || no.op === "older_than_days") && !diasValidos(no.value)) {
    return false;
  }
  return (
    typeof no.field === "string" &&
    no.field !== "" &&
    (AUTOMATION_CONDITION_OPS as readonly string[]).includes(no.op as string)
  );
}
