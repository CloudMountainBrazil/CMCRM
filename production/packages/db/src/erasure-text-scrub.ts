import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "./types.js";

/**
 * AUD12, item 1 — varredura do texto livre na eliminação do titular.
 *
 * O texto livre digitado pelo vendedor é onde o e-mail, o telefone e o nome do titular acabam
 * anotados. A eliminação (pessoa, lead ou usuário) procura SÓ os identificadores DO TITULAR, lidos
 * da linha dele ANTES de apagá-los, e troca apenas o trecho por `[removido]`. Nunca procura "qualquer
 * e-mail, telefone ou nome": o outro e-mail e o outro nome do mesmo texto ficam intactos.
 *
 * ## Regras de casamento (todas por parâmetro: o identificador nunca vira SQL)
 * - **E-mail**: igual ao do titular, sem diferenciar maiúscula, e só inteiro: o caractere antes não
 *   pode ser de e-mail (`mariana@x.com` não casa `ana@x.com`) e o de depois não pode continuar o
 *   domínio (`ana@x.com.br` não casa `ana@x.com`; `ana@x.com.` no fim da frase casa).
 * - **Telefone**: só os dígitos contam (≥ 8). Casa com até 2 separadores (espaço, `.`, `(`, `)`, `-`)
 *   entre dígitos, com `+55`/`55` opcional na frente quando o cadastro tem o número sem DDI, e não
 *   pode estar colado a outro dígito (outro número maior não casa).
 * - **Nome**: só o NOME COMPLETO (≥ 2 palavras e ≥ 5 letras), sem diferenciar maiúscula, palavra
 *   inteira, espaços entre as palavras flexíveis. Nome de uma palavra só ("Ana", "Silva") NÃO é
 *   procurado: casaria com homônimos e com outras pessoas. Limite assumido: quem tem o nome COMPLETO
 *   igual ao do titular dentro de um nome maior ("Maria Silva Santos" para a titular "Maria Silva")
 *   também é trocado no trecho; o resto do texto fica.
 * - Acento conta (sem `unaccent`): "José" não casa "Jose".
 *
 * Colunas varridas (todas têm `organization_id` e RLS; a transação é a do tenant do titular):
 * ver `FREE_TEXT_TARGETS`. `opportunity_value_trail.note` NÃO entra: a tabela é só-inserção por desenho (a role da aplicação não tem UPDATE). Texto livre que existe mas NÃO é varrido está em docs/tecnico/auditoria.md.
 */
export const REMOVED_MARK = "[removido]";

export interface SubjectIdentifiers {
  emails?: readonly (string | null | undefined)[];
  phones?: readonly (string | null | undefined)[];
  /** Nomes completos conhecidos (um nome de uma palavra só é ignorado). */
  names?: readonly (string | null | undefined)[];
}

/** Colunas de texto livre varridas. Só as que a auditoria NÃO guarda com o valor (ver 0139/AUD12). */
export const FREE_TEXT_TARGETS: ReadonlyArray<{ table: string; column: string }> = [
  { table: "company_products", column: "notes" },
  { table: "opportunity_products", column: "notes" },
  { table: "account_objections", column: "text" },
  { table: "calendar_events", column: "description" },
];

/** Escapa tudo que não é letra/dígito: em ARE, `\` + caractere não alfanumérico é literal. */
const esc = (s: string): string => s.replace(/[^\p{L}\p{N}]/gu, "\\$&");

export function buildSubjectPatterns(ids: SubjectIdentifiers): string[] {
  const out = new Set<string>();
  for (const raw of ids.emails ?? []) {
    const e = raw?.trim();
    if (!e || !e.includes("@")) continue;
    out.add(`(?<![[:alnum:]._%+-])${esc(e)}(?![[:alnum:]_%+-]|\\.[[:alnum:]])`);
  }
  for (const raw of ids.phones ?? []) {
    let d = (raw ?? "").replace(/\D/g, "");
    if (d.length < 8) continue;
    if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
    out.add(
      `(?<![[:digit:]])(\\+?55[ .()-]{0,2})?${d.split("").join("[ .()-]{0,2}")}(?![[:digit:]])`,
    );
  }
  for (const raw of ids.names ?? []) {
    const words = (raw ?? "").trim().split(/\s+/).filter(Boolean);
    if (words.length < 2 || words.join("").length < 5) continue;
    out.add(`(?<![[:alnum:]])${words.map(esc).join("\\s+")}(?![[:alnum:]])`);
  }
  return [...out];
}

/** Cada alvo varrido: quantas linhas mudaram. */
export type ScrubReport = Record<string, number>;

export async function scrubSubjectFreeText(
  trx: Transaction<Database> | Kysely<Database>,
  organizationId: string,
  ids: SubjectIdentifiers,
): Promise<ScrubReport> {
  const patterns = buildSubjectPatterns(ids);
  const report: ScrubReport = {};
  if (patterns.length === 0) return report;
  for (const { table, column } of FREE_TEXT_TARGETS) {
    const col = sql.ref(column);
    const replaced = patterns.reduce(
      (acc, p) => sql`regexp_replace(${acc}, ${p}, ${REMOVED_MARK}, 'gi')`,
      sql`${col}`,
    );
    const match = sql.join(
      patterns.map((p) => sql`${col} ~* ${p}`),
      sql` or `,
    );
    const res = await sql`
      update ${sql.table(table)} set ${col} = ${replaced}
      where organization_id = ${organizationId} and ${col} is not null and (${match})
    `.execute(trx);
    report[`${table}.${column}`] = Number(res.numAffectedRows ?? 0);
  }
  return report;
}
