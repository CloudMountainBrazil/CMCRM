import { sql, type Kysely, type RawBuilder, type Transaction } from "kysely";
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
 * ver `FREE_TEXT_TARGETS`. Dois casos especiais (AUD14):
 * - `economic_group_key_people.note`: a role da aplicação não tem UPDATE (só select/insert/delete,
 *   migration 0016). A linha é relida, apagada e reinserida com o MESMO id e o texto trocado.
 * - `opportunity_value_trail.note`: só-inserção por desenho. O texto novo é calculado aqui e
 *   ENFILEIRADO em `erasure_value_trail_scrub`; o worker (role `cmcrm_retention`, única com
 *   `UPDATE (note)`) aplica por `applyValueTrailScrub`. O texto nunca passa pelo Temporal.
 * Texto livre que existe mas NÃO é varrido está em docs/tecnico/auditoria.md.
 */
export const REMOVED_MARK = "[removido]";

export interface SubjectIdentifiers {
  emails?: readonly (string | null | undefined)[];
  phones?: readonly (string | null | undefined)[];
  /** Nomes completos conhecidos (um nome de uma palavra só é ignorado). */
  names?: readonly (string | null | undefined)[];
}

/** Colunas de texto livre varridas por UPDATE. A auditoria não guarda o valor delas (0139 e 0142). */
export const FREE_TEXT_TARGETS: ReadonlyArray<{ table: string; column: string }> = [
  { table: "company_products", column: "notes" },
  { table: "opportunity_products", column: "notes" },
  { table: "account_objections", column: "text" },
  { table: "calendar_events", column: "description" },
  // AUD14 (migration 0142): a auditoria passou a omitir o valor destas colunas.
  { table: "activities", column: "notes" },
  { table: "tasks", column: "description" },
  { table: "opportunities", column: "description" },
  { table: "economic_groups", column: "notes" },
  { table: "people", column: "notes" },
  { table: "companies", column: "last_interaction_summary" },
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
    const digits = d.split("").join("[ .()-]{0,2}");
    // "(" antes do DDD (sem prefixo 55) entra no padrão; ")" final só é consumido quando o "("
    // inicial foi (caso "(11 98765-4321)"), para não deixar "(" nem ")" órfão. O 2º padrão é o
    // anterior, intacto: o conjunto mascarado nunca fica mais estreito.
    out.add(`(?<![[:digit:]])\\(${digits}\\)(?![[:digit:]])`);
    out.add(`(?<![[:digit:]])\\(?(\\+?55[ .()-]{0,2})?${digits}(?![[:digit:]])`);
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
  report["economic_group_key_people.note"] = await scrubKeyPeopleNotes(
    trx,
    organizationId,
    patterns,
  );
  report["opportunity_value_trail.note"] = await queueValueTrailScrub(
    trx,
    organizationId,
    patterns,
  );
  return report;
}

const replaceAll = (expr: RawBuilder<unknown>, patterns: string[]) =>
  patterns.reduce((acc, p) => sql`regexp_replace(${acc}, ${p}, ${REMOVED_MARK}, 'gi')`, expr);
const matchAny = (expr: RawBuilder<unknown>, patterns: string[]) =>
  sql.join(
    patterns.map((p) => sql`${expr} ~* ${p}`),
    sql` or `,
  );

/** `economic_group_key_people` não tem UPDATE para a aplicação: relê, apaga e reinsere com o mesmo id. */
async function scrubKeyPeopleNotes(
  trx: Transaction<Database> | Kysely<Database>,
  organizationId: string,
  patterns: string[],
): Promise<number> {
  const note = sql`note`;
  const rows = await sql<{
    id: string;
    economic_group_id: string;
    person_id: string;
    created_at: string;
    nova: string;
  }>`
    select id, economic_group_id, person_id, created_at, ${replaceAll(note, patterns)} as nova
    from economic_group_key_people
    where organization_id = ${organizationId} and note is not null and (${matchAny(note, patterns)})
  `.execute(trx);
  for (const r of rows.rows) {
    await sql`delete from economic_group_key_people where id = ${r.id} and organization_id = ${organizationId}`.execute(
      trx,
    );
    await sql`
      insert into economic_group_key_people (id, organization_id, economic_group_id, person_id, note, created_at)
      values (${r.id}, ${organizationId}, ${r.economic_group_id}, ${r.person_id}, ${r.nova}, ${r.created_at})
    `.execute(trx);
  }
  return rows.rows.length;
}

/**
 * Enfileira o texto novo de `opportunity_value_trail.note` (a aplicação só INSERE). Parte do último
 * texto pendente da mesma linha, se houver, para duas eliminações seguidas sem o worker no meio
 * não desfazerem a primeira. Devolve quantas linhas foram enfileiradas.
 */
async function queueValueTrailScrub(
  trx: Transaction<Database> | Kysely<Database>,
  organizationId: string,
  patterns: string[],
): Promise<number> {
  const atual = sql`coalesce(
    (select q.new_note from erasure_value_trail_scrub q where q.trail_id = t.id
      order by q.created_at desc, q.id desc limit 1), t.note)`;
  const res = await sql`
    insert into erasure_value_trail_scrub (organization_id, trail_id, new_note)
    select t.organization_id, t.id, ${replaceAll(atual, patterns)}
    from opportunity_value_trail t
    where t.organization_id = ${organizationId} and ${atual} is not null and (${matchAny(atual, patterns)})
  `.execute(trx);
  return Number(res.numAffectedRows ?? 0);
}

/**
 * Worker, role `cmcrm_retention`: aplica a fila (último texto por linha) em
 * `opportunity_value_trail.note` e esvazia a fila da organização. Idempotente: fila vazia não faz
 * nada. Chamada a cada eliminação (pessoa, lead, usuário) e na reaplicação pós-restore.
 */
export async function applyValueTrailScrub(
  retentionTrx: Transaction<Database> | Kysely<Database>,
  organizationId: string,
): Promise<number> {
  const res = await sql<{ n: string }>`
    with ultima as (
      select distinct on (trail_id) trail_id, new_note from erasure_value_trail_scrub
      where organization_id = ${organizationId}
      order by trail_id, created_at desc, id desc),
    aplicada as (
      update opportunity_value_trail t set note = u.new_note
      from ultima u where t.id = u.trail_id and t.organization_id = ${organizationId}
      returning t.id),
    apagada as (
      delete from erasure_value_trail_scrub where organization_id = ${organizationId} returning id)
    select (select count(*) from aplicada)::text as n
  `.execute(retentionTrx);
  return Number(res.rows[0]?.n ?? 0);
}
