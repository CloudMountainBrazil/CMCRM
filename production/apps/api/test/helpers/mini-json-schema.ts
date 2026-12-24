/**
 * Validador mínimo de JSON Schema (2020-12), só com as palavras-chave que `CMCRM.v2.schema.json`
 * usa: type, const, enum, pattern, minLength, format (uuid/date-time), properties, required,
 * additionalProperties:false, allOf e if/then. Existe porque o repositório não tem `ajv` e a
 * conformidade do envelope precisa ser provada contra o ARQUIVO de schema entregue ao CMPEX, não
 * contra uma regra reescrita à mão. Palavra-chave desconhecida LANÇA (não passa em silêncio).
 */
type Schema = Record<string, unknown>;

const CONHECIDAS = new Set([
  "$schema",
  "$id",
  "title",
  "type",
  "const",
  "enum",
  "pattern",
  "minLength",
  "format",
  "properties",
  "required",
  "additionalProperties",
  "allOf",
  "if",
  "then",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function tipoDe(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

export function validar(schema: Schema, valor: unknown, caminho = "$"): string[] {
  for (const k of Object.keys(schema)) {
    if (!CONHECIDAS.has(k))
      throw new Error(`palavra-chave de schema não suportada pelo validador de teste: ${k}`);
  }
  const erros: string[] = [];
  if ("const" in schema && valor !== schema.const)
    erros.push(`${caminho}: deve ser ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(valor))
    erros.push(`${caminho}: fora do enum`);
  if (schema.type !== undefined) {
    const tipos = Array.isArray(schema.type) ? (schema.type as string[]) : [schema.type as string];
    if (!tipos.includes(tipoDe(valor)))
      erros.push(`${caminho}: tipo ${tipoDe(valor)} não permitido`);
  }
  if (typeof valor === "string") {
    if (typeof schema.minLength === "number" && valor.length < schema.minLength)
      erros.push(`${caminho}: curto demais`);
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(valor))
      erros.push(`${caminho}: não casa ${schema.pattern}`);
    if (schema.format === "uuid" && !UUID.test(valor)) erros.push(`${caminho}: não é uuid`);
    if (
      schema.format === "date-time" &&
      !(DATA_HORA.test(valor) && !Number.isNaN(Date.parse(valor)))
    )
      erros.push(`${caminho}: não é date-time`);
  }
  if (valor && typeof valor === "object" && !Array.isArray(valor)) {
    const obj = valor as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, Schema>;
    for (const r of (schema.required as string[] | undefined) ?? []) {
      if (!(r in obj)) erros.push(`${caminho}.${r}: obrigatório`);
    }
    for (const [k, v] of Object.entries(obj)) {
      const sub = props[k];
      if (sub) erros.push(...validar(sub, v, `${caminho}.${k}`));
      else if (schema.additionalProperties === false)
        erros.push(`${caminho}.${k}: propriedade não permitida`);
    }
  }
  for (const sub of (schema.allOf as Schema[] | undefined) ?? []) {
    if (sub.if) {
      if (validar(sub.if as Schema, valor, caminho).length === 0 && sub.then) {
        erros.push(...validar(sub.then as Schema, valor, caminho));
      }
    } else erros.push(...validar(sub, valor, caminho));
  }
  return erros;
}
