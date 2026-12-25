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

/** Primeiras colunas varridas, por UPDATE em SQL. A auditoria não guarda o valor delas (0139 e 0142). */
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
  for (const place of OTHER_PLACES) {
    if (place.write === "aviso") continue;
    report[`${place.table}.${place.column}`] = await scrubPlace(
      trx,
      organizationId,
      patterns,
      place,
    );
  }
  return report;
}

/**
 * Como a coluna é tratada: `update` e `reinsert` (a aplicação não tem UPDATE: apaga e reinsere a
 * linha, mesmo id) trocam o trecho; `aviso` só conta e avisa (dado oficial, cadastro de outra
 * pessoa, arquivo ou tabela que a aplicação não altera).
 */
export interface TextPlace {
  table: string;
  column: string;
  /** Como a tela chama o lugar. */
  lugar: string;
  write: "update" | "reinsert" | "aviso";
}

const places = (
  lugar: string,
  table: string,
  columns: string,
  write: TextPlace["write"] = "update",
): TextPlace[] => columns.split(" ").map((column) => ({ table, column, lugar, write }));

/**
 * O resto do texto que pode citar pessoa (texto, lista ou JSON). A auditoria de parte destas tabelas
 * guarda o valor anterior; a trilha NÃO é tocada aqui (ordem do dono) e a tela avisa.
 */
export const OTHER_PLACES: readonly TextPlace[] = [
  ...places("Atividades", "activities", "subject"),
  ...places("Tarefas", "tasks", "title"),
  ...places(
    "Reuniões (título, participantes, transcrição e resumo)",
    "meetings",
    "title attendee_names transcript_text briefing_summary briefing_action_items",
  ),
  ...places(
    "Reuniões importadas (transcrição e resumo)",
    "readai_meetings",
    "summary transcript chapters action_items participants topics",
  ),
  ...places("Agenda", "calendar_events", "title location"),
  ...places(
    "Negócios",
    "opportunities",
    "name next_action outcome_reason latest_proposal_summary risks",
  ),
  ...places("Empresas", "companies", "next_action"),
  ...places("Grupos econômicos", "economic_groups", "summary risks"),
  ...places(
    "Análises de conta feitas pela IA",
    "account_intelligence_snapshots",
    "sections evidence",
  ),
  ...places("Análises de IA (conversas)", "ai_analysis_threads", "title"),
  ...places("Análises de IA (conversas)", "ai_analysis_turns", "content output", "reinsert"),
  ...places(
    "Análises de IA salvas",
    "ai_saved_analyses",
    "name prompt summary blocks evidence",
    "reinsert",
  ),
  ...places("Análises de IA agendadas", "ai_analysis_schedules", "name prompt"),
  ...places(
    "Registros de execução da IA",
    "ai_runs",
    "input_snapshot output evidence error_message",
  ),
  ...places("Memória e base de conhecimento da IA", "ai_memory_entries", "content evidence"),
  ...places("Memória e base de conhecimento da IA", "ai_knowledge_entries", "title content"),
  ...places("Ações da IA", "ai_action_undo_log", "undo_payload"),
  ...places("Ações da IA", "ai_autonomy_promotions", "note evidence"),
  ...places("Mensagens do copiloto", "copilot_conversations", "title"),
  ...places("Mensagens do copiloto", "copilot_messages", "content tool_trace", "reinsert"),
  ...places("Resumos do dia", "daily_briefings", "lines"),
  ...places("Notificações", "notifications", "title body"),
  ...places("Aprovações", "approvals", "subject evidence"),
  ...places("Aprovações", "approval_items", "label payload decision_justification"),
  ...places("Automações", "automation_runs", "result error"),
  ...places("Conversas com outros contatos", "communications", "subject last_message_preview"),
  ...places(
    "Conversas com outros contatos",
    "communication_messages",
    "subject body body_html from_name from_address to_addresses cc_addresses bcc_addresses",
  ),
  ...places("Mensagens dos negócios", "opportunity_messages", "body sender_display_name"),
  ...places("Mensagens dos negócios", "opportunity_message_threads", "last_message_preview"),
  ...places(
    "Demandas do CMPCP (cópia guardada aqui)",
    "presales_demands",
    "envelope sheet objective",
  ),
  ...places(
    "Demandas do CMPCP (cópia guardada aqui)",
    "presales_demand_events",
    "actor_name note reason details",
  ),
  ...places(
    "Demandas do CMPCP (cópia guardada aqui)",
    "presales_demand_project_state",
    "owner_name scope_summary technical_risks poc",
  ),
  ...places(
    "Demandas do CMPCP (cópia guardada aqui)",
    "presales_demand_cancellations",
    "justification decision_note",
  ),
  ...places("Propostas (texto na tela)", "proposals", "conditions"),
  ...places("Propostas (texto na tela)", "proposal_items", "description specification"),
  ...places(
    "Propostas (texto na tela)",
    "presales_proposal_provenance",
    "approved_by_name commercial_assumptions exclusions",
  ),
  ...places("Leads", "leads", "message status_reason"),
  ...places(
    "Sugestões de enriquecimento",
    "opportunity_enrichment_suggestions",
    "value previous_value",
  ),
  ...places("Campos personalizados", "custom_field_values", "value_text"),
  ...places("Cadastros unificados (cópia anterior)", "entity_merges", "loser_snapshot"),
  // Só aviso.
  ...places(
    "Histórico de etapas dos negócios",
    "opportunity_stage_history",
    "reopened_from_outcome_reason",
    "aviso",
  ),
  ...places("Outro cadastro de pessoa", "people", "name assistant_name", "aviso"),
  ...places("Outro lead", "leads", "contact_name", "aviso"),
  ...places("Outra conversa (nome do contato)", "communications", "contact_name", "aviso"),
  ...places("Quadro societário da empresa (dado oficial)", "companies", "partners", "aviso"),
  ...places(
    "Dados de enriquecimento da empresa",
    "company_enrichment_fields",
    "value suggested_value",
    "aviso",
  ),
  ...places("Histórico de prazos", "sla_events", "detail", "aviso"),
  ...places("Texto extraído de arquivos anexados", "document_chunks", "text", "aviso"),
  ...places("Nome de arquivo anexado", "documents", "file_name", "aviso"),
  ...places("Nome de arquivo anexado", "communication_message_attachments", "file_name", "aviso"),
  ...places("Nome de arquivo anexado", "opportunity_message_attachments", "file_name", "aviso"),
  ...places(
    "Histórico de valor dos negócios (autor)",
    "opportunity_value_trail",
    "changed_by_name",
    "aviso",
  ),
];

/** O mesmo padrão do Postgres em RegExp do JavaScript. */
const toJs = (pattern: string): RegExp =>
  new RegExp(
    pattern
      .replace(/\[:alnum:\]/g, "\\p{L}\\p{N}")
      .replace(/\[:digit:\]/g, "0-9")
      .replace(/\\([^\p{L}\p{N}\\^$.*+?()[\]{}|/])/gu, "$1"),
    "giu",
  );

/** Troca (e conta) em todo texto dentro do valor: texto, lista ou objeto. As chaves ficam. */
export function replaceInValue(
  value: unknown,
  patterns: readonly RegExp[],
): { value: unknown; hits: number } {
  let hits = 0;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string")
      return patterns.reduce((acc, p) => acc.replace(p, () => (hits++, REMOVED_MARK)), v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object")
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { value: walk(value), hits };
}

/** Linhas da coluna que citam algum padrão. A quebra de linha escapada do JSON conta como espaço. */
async function rowsCiting(
  trx: Transaction<Database> | Kysely<Database>,
  organizationId: string,
  patterns: string[],
  { table, column }: { table: string; column: string },
  fora: RawBuilder<unknown> = sql``,
): Promise<Array<{ ctid: string; v: unknown }>> {
  const text = sql`regexp_replace(to_jsonb(${sql.ref(column)})::text, ${"\\\\[nrt]"}, ' ', 'g')`;
  const res = await sql<{ ctid: string; v: unknown }>`
    select ctid::text as ctid, to_jsonb(${sql.ref(column)}) as v from ${sql.table(table)}
    where organization_id = ${organizationId} and ${sql.ref(column)} is not null
      and (${matchAny(text, patterns)}) ${fora}
  `.execute(trx);
  return res.rows;
}

async function scrubPlace(
  trx: Transaction<Database> | Kysely<Database>,
  organizationId: string,
  patterns: string[],
  place: TextPlace,
): Promise<number> {
  const js = patterns.map(toJs);
  const t = sql.table(place.table);
  const col = sql.ref(place.column);
  let changed = 0;
  for (const row of await rowsCiting(trx, organizationId, patterns, place)) {
    const { value, hits } = replaceInValue(row.v, js);
    if (hits === 0) continue;
    const patch = JSON.stringify({ [place.column]: value });
    const where = sql`ctid = ${row.ctid}::tid and organization_id = ${organizationId}`;
    if (place.write === "reinsert") {
      const old = await sql<{ linha: unknown }>`
        delete from ${t} where ${where} returning to_jsonb(${t}.*) as linha`.execute(trx);
      const linha = { ...(old.rows[0]!.linha as object), [place.column]: value };
      await sql`insert into ${t} select * from jsonb_populate_record(null::${t}, ${JSON.stringify(linha)}::jsonb)`.execute(
        trx,
      );
    } else {
      await sql`update ${t} set ${col} = (jsonb_populate_record(null::${t}, ${patch}::jsonb)).${col} where ${where}`.execute(
        trx,
      );
    }
    changed++;
  }
  return changed;
}

export interface Mention {
  lugar: string;
  vezes: number;
}

export interface SubjectMentions {
  /** Onde o produto troca, e quantas vezes. */
  trocas: Mention[];
  /** Onde o identificador está e o produto NÃO troca. */
  soAviso: Mention[];
  /** Registros que citam só o primeiro nome: pode ser outra pessoa, ninguém troca às cegas. */
  primeiroNome: Mention[];
}

export interface FromSubject {
  /** Cadastro do titular: o nome dele não é "outro cadastro". */
  id: string;
  /** Conversas que serão apagadas inteiras: o que está nelas não é troca nem aviso. */
  deletedCommunications?: string[];
}

function outsideSubject(
  place: { table: string; write: string },
  subject: FromSubject | undefined,
): RawBuilder<unknown> | undefined {
  if (!subject) return undefined;
  if (place.write === "aviso" && (place.table === "people" || place.table === "leads")) {
    return sql`and id <> ${subject.id}`;
  }
  const ids = subject.deletedCommunications ?? [];
  if (ids.length === 0) return undefined;
  const gone = sql`(${sql.join(ids)})`;
  if (place.table === "communications") return sql`and id not in ${gone}`;
  if (place.table === "communication_messages") return sql`and communication_id not in ${gone}`;
  if (place.table === "communication_message_attachments") {
    return sql`and communication_message_id not in (
      select id from communication_messages where communication_id in ${gone})`;
  }
  return undefined;
}

/** Conta, sem escrever nada. Rodar ANTES da troca. Não devolve texto nem identificador. */
export async function findSubjectMentions(
  trx: Transaction<Database> | Kysely<Database>,
  organizationId: string,
  ids: SubjectIdentifiers,
  firstName?: string | null,
  subject?: FromSubject,
): Promise<SubjectMentions> {
  const patterns = buildSubjectPatterns(ids);
  const first = (firstName ?? "").trim().split(/\s+/)[0] ?? "";
  const firstPattern = first.length >= 3 ? [`(?<![[:alnum:]])${esc(first)}(?![[:alnum:]])`] : [];
  const all: Array<{ table: string; column: string; lugar: string; write: string }> = [
    ...FREE_TEXT_TARGETS.map((x) => ({
      ...x,
      lugar: x.table === "account_objections" ? "Objeções" : "Anotações e descrições",
      write: "update",
    })),
    {
      table: "economic_group_key_people",
      column: "note",
      lugar: "Anotações e descrições",
      write: "update",
    },
    {
      table: "opportunity_value_trail",
      column: "note",
      lugar: "Anotações e descrições",
      write: "update",
    },
    ...OTHER_PLACES,
  ];
  const sums = { trocas: new Map(), soAviso: new Map(), primeiroNome: new Map() };
  const add = (m: Map<string, number>, lugar: string, n: number) => {
    if (n > 0) m.set(lugar, (m.get(lugar) ?? 0) + n);
  };
  const jsFull = patterns.map(toJs);
  const jsFirst = firstPattern.map(toJs);
  for (const place of all) {
    const search = [...patterns, ...firstPattern];
    if (search.length === 0) break;
    const fora = outsideSubject(place, subject);
    for (const row of await rowsCiting(trx, organizationId, search, place, fora)) {
      const full = replaceInValue(row.v, jsFull);
      add(place.write === "aviso" ? sums.soAviso : sums.trocas, place.lugar, full.hits);
      // Nome de outro cadastro não é "citação pelo primeiro nome".
      if (place.write !== "aviso" && replaceInValue(full.value, jsFirst).hits > 0)
        add(sums.primeiroNome, place.lugar, 1);
    }
  }
  const list = (m: Map<string, number>) => [...m].map(([lugar, vezes]) => ({ lugar, vezes }));
  return {
    trocas: list(sums.trocas),
    soAviso: list(sums.soAviso),
    primeiroNome: list(sums.primeiroNome),
  };
}

/** Outra pessoa, usuário ou lead com o MESMO nome completo: o nome não decide quem é. */
export async function countNamesakes(
  trx: Transaction<Database> | Kysely<Database>,
  organizationId: string,
  subject: {
    id: string;
    name: string | null | undefined;
    contacts: readonly string[];
  },
): Promise<number> {
  const name = (subject.name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!name) return 0;
  const same = (col: string) =>
    sql`lower(regexp_replace(trim(${sql.ref(col)}), ${"\\s+"}, ' ', 'g')) = ${name}`;
  const res = await sql<{ n: string }>`
    select (
      (select count(*) from people where organization_id = ${organizationId}
         and id <> ${subject.id} and anonymized_at is null and ${same("name")})
      + (select count(*) from users where organization_id = ${organizationId}
         and id <> ${subject.id} and status <> 'removido' and ${same("name")})
      + (select count(*) from leads where organization_id = ${organizationId}
         and id <> ${subject.id} and anonymized_at is null and ${same("contact_name")}
         and channel_handle <> all(${[...subject.contacts]}::text[]))
    )::text as n
  `.execute(trx);
  return Number(res.rows[0]?.n ?? 0);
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
