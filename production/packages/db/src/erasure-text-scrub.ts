import { sql, type Kysely, type RawBuilder, type Transaction } from "kysely";
import type { Database } from "./types.js";
import {
  buildMatcher,
  identificaContato,
  namePattern,
  type Matcher,
  type SubjectIdentifiers,
} from "./erasure-text-match.js";
import {
  abrirCampo,
  campoCifrado,
  cifrarTexto,
  colunaCifrada,
  fecharCampo,
  lerTexto,
} from "./message-crypto.js";

export * from "./erasure-text-match.js";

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
 * - **Nome**: só o NOME COMPLETO, inteiro e delimitado. Não troca (só conta, para alguém decidir)
 *   quando há outro cadastro com o mesmo nome ou um nome que o contém, ou quando a palavra ao lado
 *   parece sobrenome ou prenome (ver `erasure-text-match.ts`).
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
    "title attendee_names transcript_text briefing_summary briefing_action_items notes_text outcome suggestions",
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
  ...places("Demandas do CMPCP (cópia guardada aqui)", "presales_update_sends", "body"),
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
  // Porte L1 (0187 a 0192).
  ...places("Rascunhos de oportunidade por arquivo", "documents", "draft_fields"),
  ...places("Revisões de documento", "document_reviews", "edits"),
  ...places("Caixa de fornecedores", "supplier_events", "proposal"),
  ...places("Mensagens da equipe", "team_letters", "envelope"),
  ...places("Grupos da equipe (nome)", "team_groups", "name"),
  ...places("Separação de lotes (justificativa)", "bid_leads", "separation_reason"),
  ...places("Licitações (o que foi informado no lead)", "bids", "informed"),
  // Só aviso.
  ...places("Licitações (dado público do edital)", "bids", "agency_name title", "aviso"),
  ...places("Licitações (dado público do edital)", "bid_lots", "title", "aviso"),
  ...places("Radar (aviso publicado)", "radar_entries", "notice evidence", "aviso"),
  ...places("Radar (aviso publicado)", "radar_versions", "notice evidence", "aviso"),
  ...places("Radar (edital na fila)", "radar_pending", "raw partial", "aviso"),
  ...places(
    "Histórico de etapas dos negócios",
    "opportunity_stage_history",
    "reopened_from_outcome_reason",
    "aviso",
  ),
  ...places("Justificativa da data da venda", "opportunity_win_dates", "justification", "aviso"),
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
  ...places("Texto extraído de arquivos anexados", "document_chunks", "text"),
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

/**
 * Tabelas de tenant com coluna de texto que o esquecimento NÃO troca nem avisa. Tabela nova entra
 * em `FREE_TEXT_TARGETS` (anotação/descrição), em `OTHER_PLACES` (o resto; `"aviso"` = só conta) ou
 * aqui, com o motivo: `erasure-completude.spec.ts` falha enquanto não estiver em uma delas. A guarda
 * é por tabela: coluna nova em tabela já alcançada precisa ser acrescentada à mão.
 */
const foraDaTroca = (motivo: string, tabelas: string): Record<string, string> =>
  Object.fromEntries(tabelas.split(" ").map((tabela) => [tabela, motivo]));

export const FORA_DO_ESQUECIMENTO: Readonly<Record<string, string>> = {
  record_photos: "imagem de cadastro; a do titular é apagada pela anonimização da pessoa",
  ...foraDaTroca(
    "o que a ocultação da trilha procura (0297): só a função lê; sai quando a troca fecha",
    "erasure_mask_terms",
  ),
  ...foraDaTroca(
    "aviso de esquecimento entre as pontas (0290): identificadores e a decisão, prova do atendimento",
    "pair_erasure_notices",
  ),
  ...foraDaTroca(
    "tratada por outro passo do esquecimento ou pela ocultação da trilha",
    "audit_log data_subject_requests users erasure_demand_envelopes erasure_text_jobs erasure_value_trail_scrub",
  ),
  ...foraDaTroca(
    "credencial, sessão ou protocolo de identidade: fora da troca de texto",
    "account_access_links iam_account_link iam_applied_operation iam_availability_evidence iam_contingency_code iam_contingency_credential iam_contingency_event iam_ended_sid iam_event_outbox iam_handover_parked iam_integration iam_jwks_cache iam_link_state iam_login_tx iam_logout_outbox iam_machine_jti iam_machine_key iam_refusal_ledger iam_temporary_access integration_calendar_connections integration_connections integration_custom_email_connections integration_settings integration_watches password_history user_sessions",
  ),
  ...foraDaTroca(
    "configuração ou catálogo da empresa: não é varrida",
    "ai_agent_settings approval_tiers automation_rules custom_field_definitions custom_field_options radar_profiles supplier_inbox data_retention_policies notification_templates organization_holidays permission_profiles pipelines products report_definitions sales_targets stages subverticals taxonomy_terms teams today_digest_preferences user_ui_preferences vertical_catalog_state verticals",
  ),
  ...foraDaTroca(
    "registro técnico, indicador ou integração: não é varrida",
    "account_health_snapshots ai_budget_reservations ai_execution_calls audit_chain_tombstone cmpex_outbox enrichment_runs opportunity_addendum_ledger opportunity_cmpex_projects owner_backfill_log pipeline_health_snapshots presales_demand_documents presales_inbound_idempotency presales_proposal_document_history tenant_exports bid_origins bid_doubts radar_tracks radar_pdf_imports bid_merges bid_reminders bid_lot_values bid_forecasts supplier_isolated retention_file_queue presales_envio_falhas chaves_de_criacao",
  ),
  ...foraDaTroca(
    "vínculo de pessoa com conta ou negócio (cargo, área, papel): o texto não é trocado",
    "company_people opportunity_stakeholders",
  ),
};

/** Cada alvo varrido: quantas linhas mudaram. */
export type ScrubReport = Record<string, number>;

type Db = Transaction<Database> | Kysely<Database>;

export interface Step {
  table: string;
  column: string;
  lugar: string;
  write: "update" | "reinsert" | "trilha" | "envelope";
}

/** Tudo o que a troca percorre, em ordem fixa (o cursor do trabalho em segundo plano é o índice). */
export const SCRUB_STEPS: readonly Step[] = [
  ...FREE_TEXT_TARGETS.map((x): Step => ({
    ...x,
    lugar: x.table === "account_objections" ? "Objeções" : "Anotações e descrições",
    write: "update",
  })),
  {
    table: "economic_group_key_people",
    column: "note",
    lugar: "Anotações e descrições",
    write: "reinsert",
  },
  {
    table: "opportunity_value_trail",
    column: "note",
    lugar: "Anotações e descrições",
    write: "trilha",
  },
  ...OTHER_PLACES.filter((p) => p.write !== "aviso").map((p): Step => ({
    ...p,
    write:
      p.table === "presales_demands" && p.column === "envelope"
        ? "envelope"
        : (p.write as "update" | "reinsert"),
  })),
];

const matchAny = (expr: RawBuilder<unknown>, patterns: string[]) =>
  sql.join(
    patterns.map((p) => sql`${expr} ~* ${p}`),
    sql` or `,
  );
/** A quebra de linha escapada do JSON conta como espaço. */
const asText = (v: RawBuilder<unknown>) =>
  sql`regexp_replace(to_jsonb(${v})::text, ${"\\\\[nrt]"}, ' ', 'g')`;

interface Row {
  id: string;
  v: unknown;
  entregue?: boolean;
  /** JSON com campo que não abriu: o que está gravado, para não ser trocado pela marca. */
  intacto?: Record<string, unknown>;
}

/** Tabelas que o dono da linha lê (0189, 0192): a ocultação só as alcança declarando a operação. */
const SO_NA_PRIVACIDADE = new Set(["document_reviews", "team_letters"]);

/** Vale até o fim da transação; ligada só quando a varredura chega numa dessas tabelas. */
async function operacaoDePrivacidade(trx: Db, table: string): Promise<void> {
  const valor = SO_NA_PRIVACIDADE.has(table) ? "on" : "";
  await sql`select set_config('app.privacy_operation', ${valor}, true)`.execute(trx);
}

/** Um lote de linhas que citam algum padrão, em ordem de id, depois de `after`. */
async function selectBatch(
  trx: Db,
  organizationId: string,
  patterns: string[],
  { table, column, write }: { table: string; column: string; write: string },
  after: string | null,
  limit: number,
  lock: boolean,
  fora: RawBuilder<unknown> = sql``,
  cita?: (valor: unknown) => boolean,
  semAbrir?: Set<string>,
): Promise<Row[]> {
  if (colunaCifrada(table, column) || campoCifrado(table, column)) {
    return selectCifradas(
      trx,
      organizationId,
      patterns,
      table,
      column,
      after,
      limit,
      lock,
      cita,
      semAbrir,
    );
  }
  const depois = after === null ? sql`` : sql`and t.id > ${after}`;
  const forUpdate = lock ? sql`for update of t` : sql``;
  let value: RawBuilder<unknown> = sql`t.${sql.ref(column)}`;
  let extra: RawBuilder<unknown> = sql``;
  let join: RawBuilder<unknown> = sql``;
  if (write === "trilha") {
    value = sql`coalesce((select q.new_note from erasure_value_trail_scrub q where q.trail_id = t.id
      order by q.created_at desc, q.id desc limit 1), t.note)`;
  }
  if (write === "envelope") {
    value = sql`coalesce(e.envelope, t.envelope)`;
    // `espelho` e descartada não têm entrega a esperar: a cópia muda já.
    extra = sql`, (t.delivery_status in ('entregue', 'espelho') or t.discarded_at is not null) as entregue`;
    join = sql`left join erasure_demand_envelopes e on e.demand_id = t.id`;
  }
  await operacaoDePrivacidade(trx, table);
  const res = await sql<Row>`
    select t.id::text as id, to_jsonb(${value}) as v ${extra}
    from ${sql.table(table)} t ${join}
    where t.organization_id = ${organizationId} and ${value} is not null
      and (${matchAny(asText(value), patterns)}) ${depois} ${fora}
    order by t.id limit ${limit} ${write === "trilha" ? sql`` : forUpdate}
  `.execute(trx);
  return res.rows;
}

/**
 * Texto cifrado não se filtra em SQL: decifra por páginas, na ordem de id, e devolve até `limit`
 * linhas que citam. Menos que `limit` = a tabela acabou, mesmo contrato de `selectBatch`.
 */
async function selectCifradas(
  trx: Db,
  organizationId: string,
  patterns: string[],
  table: string,
  column: string,
  after: string | null,
  limit: number,
  lock: boolean,
  cita?: (valor: unknown) => boolean,
  semAbrir?: Set<string>,
): Promise<Row[]> {
  const texto = colunaCifrada(table, column);
  const json = campoCifrado(table, column);
  await operacaoDePrivacidade(trx, table);
  const achadas: Row[] = [];
  let depois = after;
  const pagina = 500;
  for (;;) {
    const res = await sql<{ id: string; v: unknown; chave: string | null }>`
      select t.id::text as id, t.${sql.ref(column)} as v,
             ${texto ? sql`t.cifra_chave` : sql`null`} as chave
      from ${sql.table(table)} t
      where t.organization_id = ${organizationId} and t.${sql.ref(column)} is not null
        ${depois === null ? sql`` : sql`and t.id > ${depois}`}
      order by t.id limit ${pagina} ${lock ? sql`for update of t` : sql``}
    `.execute(trx);
    for (const r of res.rows) {
      const row: Row = { id: r.id, v: r.v };
      let ilegivel: boolean;
      if (json) {
        const gravado = r.v as Record<string, unknown>;
        const aberto = abrirCampo(organizationId, table, r.id, gravado);
        ilegivel = aberto.ilegivel;
        row.v = aberto.json;
        if (ilegivel) row.intacto = gravado;
      } else {
        const lido = lerTexto(organizationId, texto!.coluna, r.id, r.v as string, r.chave);
        ilegivel = lido.ilegivel;
        row.v = lido.texto;
      }
      if (ilegivel) semAbrir?.add(r.id);
      // Coluna que não abre não se troca: não há o que procurar na marca.
      if (ilegivel && !json) continue;
      if (patterns.length > 0 && cita!(row.v)) achadas.push(row);
      if (achadas.length >= limit) return achadas;
    }
    if (res.rows.length < pagina) return achadas;
    depois = res.rows[res.rows.length - 1]!.id;
  }
}

const citaPor = (matcher: Matcher) => (valor: unknown) => {
  const r = matcher.apply(valor);
  return r.hits + r.doubts > 0;
};

const exactly = (got: bigint | undefined, want: number, onde: string) => {
  // Menos linhas que o lido = alguém mexeu no meio: desfaz o lote e tenta de novo, não finge.
  if (Number(got ?? 0) !== want) throw new Error(`troca incompleta em ${onde}: tente novamente`);
};

export interface BatchResult {
  /** `null` = a coluna acabou. */
  next: string | null;
  rows: number;
  hits: number;
  /** Demandas não entregues cuja cópia limpa ficou guardada para a entrega. */
  retidas?: string[];
}

/**
 * Troca UM lote de uma coluna. Precisa rodar dentro de uma transação: as linhas lidas ficam travadas
 * até o commit, então texto salvo por outra pessoa no meio não se perde nem escapa.
 */
export async function scrubBatch(
  trx: Db,
  organizationId: string,
  matcher: Matcher,
  step: Step,
  after: string | null,
  limit: number,
): Promise<BatchResult> {
  if (matcher.sqlPatterns.length === 0) return { next: null, rows: 0, hits: 0 };
  const t = sql.table(step.table);
  const col = sql.ref(step.column);
  const lock = step.write === "update" || step.write === "envelope";
  const rows = await selectBatch(
    trx,
    organizationId,
    matcher.sqlPatterns,
    step,
    after,
    limit,
    lock,
    sql``,
    citaPor(matcher),
  );
  const next = rows.length < limit ? null : rows[rows.length - 1]!.id;
  let hits = 0;
  const changed: Array<Row & { novo: unknown }> = [];
  if (step.write === "reinsert") {
    // Sem UPDATE para a aplicação: o DELETE trava e devolve a versão atual, que volta com o texto novo.
    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return { next, rows: 0, hits: 0 };
    const old = await sql<{ linha: Record<string, unknown> }>`
      delete from ${t} where organization_id = ${organizationId} and id in (${sql.join(ids)})
      returning to_jsonb(${t}.*) as linha`.execute(trx);
    let n = 0;
    const linhas = old.rows.map(({ linha }) => {
      const r = matcher.apply(linha[step.column]);
      if (r.hits === 0) return linha;
      hits += r.hits;
      n++;
      return { ...linha, [step.column]: r.value };
    });
    const res = await sql`insert into ${t}
      select * from jsonb_populate_recordset(null::${t}, ${JSON.stringify(linhas)}::jsonb)`.execute(
      trx,
    );
    exactly(res.numAffectedRows, linhas.length, step.table);
    return { next, rows: n, hits };
  }
  for (const row of rows) {
    const r = matcher.apply(row.v);
    if (r.hits === 0) continue;
    hits += r.hits;
    changed.push({ ...row, novo: r.value });
  }
  if (changed.length === 0) return { next, rows: 0, hits };
  if (step.write === "trilha") {
    const novos = JSON.stringify(changed.map((c) => ({ trail_id: c.id, new_note: c.novo })));
    const res = await sql`
      insert into erasure_value_trail_scrub (organization_id, trail_id, new_note)
      select ${organizationId}, x.trail_id, x.new_note
      from jsonb_to_recordset(${novos}::jsonb) as x(trail_id uuid, new_note text)`.execute(trx);
    exactly(res.numAffectedRows, changed.length, step.table);
    return { next, rows: changed.length, hits };
  }
  if (campoCifrado(step.table, step.column)) {
    // Volta cifrado; o campo que não abriu volta como estava.
    for (const c of changed) {
      const novo = { ...(c.novo as Record<string, unknown>) };
      if (c.intacto) {
        novo.body = c.intacto.body;
        novo.bodyKey = c.intacto.bodyKey;
      }
      const fechado = JSON.stringify(fecharCampo(organizationId, step.table, c.id, novo));
      const res = await sql`update ${t} set ${col} = ${fechado}::jsonb
        where id = ${c.id} and organization_id = ${organizationId}`.execute(trx);
      exactly(res.numAffectedRows, 1, step.table);
    }
    return { next, rows: changed.length, hits };
  }
  const cifrada = colunaCifrada(step.table, step.column);
  if (cifrada) {
    // O trecho sai do texto aberto e o resultado volta cifrado, com a chave ativa.
    for (const c of changed) {
      const { valor, chave } = cifrarTexto(organizationId, cifrada.coluna, c.id, c.novo as string);
      const res = await sql`update ${t} set ${col} = ${valor}, cifra_chave = ${chave}
        where id = ${c.id} and organization_id = ${organizationId}`.execute(trx);
      exactly(res.numAffectedRows, 1, step.table);
    }
    return { next, rows: changed.length, hits };
  }
  const direto = step.write === "envelope" ? changed.filter((c) => c.entregue) : changed;
  if (direto.length > 0) {
    const patch = JSON.stringify(direto.map((c) => ({ id: c.id, [step.column]: c.novo })));
    const res = await sql`
      update ${t} as t set ${col} = s.${col}
      from jsonb_populate_recordset(null::${t}, ${patch}::jsonb) s
      where t.id = s.id and t.organization_id = ${organizationId}`.execute(trx);
    exactly(res.numAffectedRows, direto.length, step.table);
  }
  if (step.write === "envelope") {
    // Demanda ainda não entregue: o corpo é congelado (mesma chave, corpo diferente = 409). A versão
    // sem o nome fica guardada e o gatilho da 0184 a aplica quando a demanda virar `entregue`.
    for (const c of changed) {
      if (c.entregue) {
        await sql`delete from erasure_demand_envelopes where demand_id = ${c.id}`.execute(trx);
      } else {
        await sql`
          insert into erasure_demand_envelopes (demand_id, organization_id, envelope)
          values (${c.id}, ${organizationId}, ${JSON.stringify(c.novo)}::jsonb)
          on conflict (demand_id) do update set envelope = excluded.envelope`.execute(trx);
      }
    }
  }
  const retidas =
    step.write === "envelope" ? changed.filter((c) => !c.entregue).map((c) => c.id) : [];
  return { next, rows: changed.length, hits, retidas };
}

/**
 * Há mais que `limite` registros que CITAM o titular? Conta o que é lido, inclusive o que ficará em
 * dúvida (homônimo): a troca na requisição percorre e trava essas linhas do mesmo jeito. Para assim
 * que passa: é a única leitura que a requisição faz para decidir o segundo plano. Só lê.
 */
export async function passaDoLimite(
  trx: Db,
  organizationId: string,
  ids: SubjectIdentifiers,
  limite: number,
): Promise<boolean> {
  const matcher = buildMatcher(ids);
  if (matcher.sqlPatterns.length === 0) return false;
  let n = 0;
  for (const step of SCRUB_STEPS) {
    let after: string | null = null;
    do {
      const rows: Row[] = await selectBatch(
        trx,
        organizationId,
        matcher.sqlPatterns,
        step,
        after,
        limite + 1,
        false,
        sql``,
        citaPor(matcher),
      );
      n += rows.length;
      if (n > limite) return true;
      after = rows.length <= limite ? null : rows[rows.length - 1]!.id;
    } while (after !== null);
  }
  return false;
}

/** Demandas ainda não entregues cuja cópia CITA o titular (seria trocada). Só lê. */
export async function contarDemandasQueCitam(
  trx: Db,
  organizationId: string,
  ids: SubjectIdentifiers,
): Promise<number> {
  const matcher = buildMatcher(ids);
  if (matcher.sqlPatterns.length === 0) return 0;
  const step = { table: "presales_demands", column: "envelope", write: "envelope" };
  let n = 0;
  let after: string | null = null;
  do {
    const rows: Row[] = await selectBatch(
      trx,
      organizationId,
      matcher.sqlPatterns,
      step,
      after,
      1000,
      false,
    );
    n += rows.filter((r) => !r.entregue && matcher.apply(r.v).hits > 0).length;
    after = rows.length < 1000 ? null : rows[rows.length - 1]!.id;
  } while (after !== null);
  return n;
}

/** R5-03: quantas mensagens de negócio citam o titular. Só a contagem sai: quem revisa decide. */
export async function contarMensagensDeNegocioQueCitam(
  trx: Db,
  organizationId: string,
  ids: SubjectIdentifiers,
): Promise<{ citam: number; semAbrir: string[] }> {
  const matcher = buildMatcher(ids);
  if (matcher.sqlPatterns.length === 0) return { citam: 0, semAbrir: [] };
  const semAbrir = new Set<string>();
  const linhas = await selectCifradas(
    trx,
    organizationId,
    matcher.sqlPatterns,
    "opportunity_messages",
    "body",
    null,
    Number.MAX_SAFE_INTEGER,
    false,
    citaPor(matcher),
    semAbrir,
  );
  return { citam: linhas.length, semAbrir: [...semAbrir] };
}

/** Só lê: o que ainda cita o titular numa coluna, depois da troca. */
export async function checkStep(
  trx: Db,
  organizationId: string,
  matcher: Matcher,
  step: Step,
  limit = 1000,
): Promise<{ restam: number; duvidas: number; formas: string[]; ilegiveis: number }> {
  const semAbrir = new Set<string>();
  let restam = 0;
  let duvidas = 0;
  const formas = new Set<string>();
  if (matcher.sqlPatterns.length === 0) return { restam, duvidas, formas: [], ilegiveis: 0 };
  let after: string | null = null;
  do {
    const rows: Row[] = await selectBatch(
      trx,
      organizationId,
      matcher.sqlPatterns,
      step,
      after,
      limit,
      false,
      sql``,
      citaPor(matcher),
      semAbrir,
    );
    for (const row of rows) {
      const r = matcher.apply(row.v);
      if (r.hits > 0) restam++;
      duvidas += r.doubts;
      for (const f of r.formas) if (formas.size < 10) formas.add(f);
    }
    after = rows.length < limit ? null : rows[rows.length - 1]!.id;
  } while (after !== null);
  return { restam, duvidas, formas: [...formas], ilegiveis: semAbrir.size };
}

export interface ScrubOutcome {
  report: ScrubReport;
  /** Trocas feitas, por lugar da tela (ocorrências). */
  trocas: Mention[];
  /** Registros que ainda citam depois da troca. */
  restam: Mention[];
  /** Registros que não abriram: não dá para dizer que não citam o titular. */
  ilegiveis: Mention[];
}

const toList = (m: Map<string, number>): Mention[] =>
  [...m].map(([lugar, vezes]) => ({ lugar, vezes }));

/** A troca inteira na transação de quem chama (volume pequeno), já conferida. */
export async function scrubAndCheck(
  trx: Db,
  organizationId: string,
  ids: SubjectIdentifiers,
): Promise<ScrubOutcome> {
  const matcher = buildMatcher(ids);
  const report: ScrubReport = {};
  const trocas = new Map<string, number>();
  const restam = new Map<string, number>();
  const ilegiveis = new Map<string, number>();
  if (matcher.sqlPatterns.length === 0) return { report, trocas: [], restam: [], ilegiveis: [] };
  // Linha salva no meio, numa coluna já percorrida: a conferência acha e há mais uma volta.
  for (let volta = 1; volta <= 3; volta++) {
    for (const step of SCRUB_STEPS) {
      let after: string | null = null;
      let rows = 0;
      do {
        const r: BatchResult = await scrubBatch(trx, organizationId, matcher, step, after, 1000);
        after = r.next;
        rows += r.rows;
        if (r.hits > 0) trocas.set(step.lugar, (trocas.get(step.lugar) ?? 0) + r.hits);
      } while (after !== null);
      const chave = `${step.table}.${step.column}`;
      report[chave] = (report[chave] ?? 0) + rows;
    }
    restam.clear();
    ilegiveis.clear();
    for (const step of SCRUB_STEPS) {
      const c = await checkStep(trx, organizationId, matcher, step);
      if (c.ilegiveis > 0)
        ilegiveis.set(step.lugar, (ilegiveis.get(step.lugar) ?? 0) + c.ilegiveis);
      if (c.restam > 0) restam.set(step.lugar, (restam.get(step.lugar) ?? 0) + c.restam);
    }
    if (restam.size === 0) break;
  }
  return { report, trocas: toList(trocas), restam: toList(restam), ilegiveis: toList(ilegiveis) };
}

export async function scrubSubjectFreeText(
  trx: Db,
  organizationId: string,
  ids: SubjectIdentifiers,
): Promise<ScrubReport> {
  return (await scrubAndCheck(trx, organizationId, ids)).report;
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
  /** O nome inteiro aparece, mas pode ser de outra pessoa: não se troca (ocorrências). */
  duvidas: Mention[];
  /** E-mail ou telefone compartilhado com outro cadastro: não se troca (ocorrências). */
  contatos: Mention[];
  /** Como o nome apareceu nessas dúvidas (no máximo 10). */
  formas: string[];
  /** Quantos registros seriam percorridos pela troca: decide se ela roda em segundo plano. */
  registros: number;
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
    return sql`and t.id <> ${subject.id}`;
  }
  const ids = subject.deletedCommunications ?? [];
  if (ids.length === 0) return undefined;
  const gone = sql`(${sql.join(ids)})`;
  if (place.table === "communications") return sql`and t.id not in ${gone}`;
  if (place.table === "communication_messages") return sql`and t.communication_id not in ${gone}`;
  if (place.table === "communication_message_attachments") {
    return sql`and t.communication_message_id not in (
      select id from communication_messages where communication_id in ${gone})`;
  }
  return undefined;
}

/** Conta, sem escrever nada. Rodar ANTES da troca. */
export async function findSubjectMentions(
  trx: Db,
  organizationId: string,
  ids: SubjectIdentifiers,
  firstName?: string | null,
  subject?: FromSubject,
): Promise<SubjectMentions> {
  const matcher = buildMatcher(ids);
  const first = (firstName ?? "").trim().split(/\s+/)[0] ?? "";
  const firstPattern = first.length >= 3 ? [`(?<![[:alnum:]])${esc(first)}(?![[:alnum:]])`] : [];
  const firstRe =
    first.length >= 3
      ? new RegExp(
          `(?<![\\p{L}\\p{N}])${first.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}(?![\\p{L}\\p{N}])`,
          "iu",
        )
      : null;
  const all: ReadonlyArray<{ table: string; column: string; lugar: string; write: string }> = [
    ...SCRUB_STEPS,
    ...OTHER_PLACES.filter((p) => p.write === "aviso"),
  ];
  const sums = {
    trocas: new Map<string, number>(),
    soAviso: new Map<string, number>(),
    primeiroNome: new Map<string, number>(),
    duvidas: new Map<string, number>(),
    contatos: new Map<string, number>(),
  };
  const formas = new Set<string>();
  let registros = 0;
  const add = (m: Map<string, number>, lugar: string, n: number) => {
    if (n > 0) m.set(lugar, (m.get(lugar) ?? 0) + n);
  };
  const search = [...matcher.sqlPatterns, ...firstPattern];
  for (const place of all) {
    if (search.length === 0) break;
    const aviso = place.write === "aviso";
    const fora = outsideSubject(place, subject);
    let after: string | null = null;
    do {
      const rows: Row[] = await selectBatch(
        trx,
        organizationId,
        search,
        place,
        after,
        1000,
        false,
        fora,
        (v) => citaPor(matcher)(v) || (firstRe?.test(String(v)) ?? false),
      );
      for (const row of rows) {
        const r = matcher.apply(row.v);
        if (aviso) add(sums.soAviso, place.lugar, r.hits + r.doubts);
        else {
          add(sums.trocas, place.lugar, r.hits);
          add(sums.duvidas, place.lugar, r.doubts - r.shared);
          add(sums.contatos, place.lugar, r.shared);
          for (const f of r.formas) if (formas.size < 10) formas.add(f);
          if (r.hits > 0) registros++;
          // Nome de outro cadastro não é "citação pelo primeiro nome".
          if (
            r.doubts - r.shared === 0 &&
            firstRe?.test(JSON.stringify(r.value).replace(/\\[nrt]/g, " "))
          )
            add(sums.primeiroNome, place.lugar, 1);
        }
      }
      after = rows.length < 1000 ? null : rows[rows.length - 1]!.id;
    } while (after !== null);
  }
  return {
    trocas: toList(sums.trocas),
    soAviso: toList(sums.soAviso),
    primeiroNome: toList(sums.primeiroNome),
    duvidas: toList(sums.duvidas),
    contatos: toList(sums.contatos),
    formas: [...formas],
    registros,
  };
}

/** Outra pessoa, usuário ou lead com o mesmo nome, ou um nome que o CONTÉM: o nome não decide quem é. */
export async function countNamesakes(
  trx: Transaction<Database> | Kysely<Database>,
  organizationId: string,
  subject: {
    id: string;
    name: string | null | undefined;
    contacts: readonly string[];
  },
): Promise<number> {
  const words = (subject.name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const name = words.join(" ").toLowerCase();
  const proprios = subject.contacts.filter(
    (c) => identificaContato("email", c) || identificaContato("telefone", c),
  );
  const same = (col: string) =>
    words.length < 2
      ? sql`lower(trim(${sql.ref(col)})) = ${name}`
      : sql`${sql.ref(col)} ~* ${namePattern(words)}`;
  const res = await sql<{ n: string }>`
    select (
      (select count(*) from people where organization_id = ${organizationId}
         and id <> ${subject.id} and anonymized_at is null and ${same("name")})
      + (select count(*) from users where organization_id = ${organizationId}
         and id <> ${subject.id} and status <> 'removido' and ${same("name")})
      + (select count(*) from leads where organization_id = ${organizationId}
         and id <> ${subject.id} and anonymized_at is null and ${same("contact_name")}
         and channel_handle <> all(${proprios}::text[]))
    )::text as n
  `.execute(trx);
  return Number(res.rows[0]?.n ?? 0);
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
