import { sql, type Kysely } from "kysely";

/**
 * R4-3-005: situação, resultado, texto/ata, arquivos e sugestões de ação na própria reunião.
 * Os três textos novos ficam fora da trilha (como nas demais colunas de texto livre, 0142). A
 * trilha já gravada não é tocada. A chave única impede a mesma ação de virar duas tarefas.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table meetings
    add column situation text not null default 'agendada'
      check (situation in ('agendada', 'realizada', 'nao_realizada', 'cancelada')),
    add column outcome text,
    add column notes_text text,
    add column suggestions jsonb`.execute(db);
  await sql`alter table documents
    add column meeting_id uuid references meetings(id) on delete set null`.execute(db);
  await sql`create index documents_meeting_idx on documents (meeting_id)
    where meeting_id is not null`.execute(db);
  await sql`alter table tasks
    add column meeting_id uuid references meetings(id) on delete set null,
    add column meeting_action_key text`.execute(db);
  await sql`create unique index tasks_meeting_action_uidx
    on tasks (organization_id, meeting_id, meeting_action_key)
    where meeting_action_key is not null`.execute(db);
  await trocaGatilho(
    db,
    /audit_log_capture\(\)/,
    "audit_log_capture_omit('notes_text', 'outcome', 'suggestions')",
  );
}

async function trocaGatilho(db: Kysely<unknown>, de: RegExp, para: string): Promise<void> {
  const { rows } = await sql<{ tgname: string; def: string }>`
    select tgname, pg_get_triggerdef(oid) as def from pg_trigger
    where tgrelid = 'meetings'::regclass and not tgisinternal
      and tgfoid::regproc::text in ('audit_log_capture', 'audit_log_capture_omit')`.execute(db);
  if (rows.length !== 1) {
    throw new Error(`R4-3-005: esperava 1 gatilho de auditoria em meetings, achei ${rows.length}`);
  }
  const { tgname, def } = rows[0]!;
  if (!de.test(def)) throw new Error(`R4-3-005: gatilho ${tgname} fora do padrão: ${def}`);
  await sql.raw(`drop trigger ${tgname} on meetings`).execute(db);
  await sql.raw(def.replace(de, para)).execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await trocaGatilho(db, /audit_log_capture_omit\([^)]*\)/, "audit_log_capture()");
  await sql`alter table tasks drop column meeting_action_key, drop column meeting_id`.execute(db);
  await sql`alter table documents drop column meeting_id`.execute(db);
  await sql`alter table meetings
    drop column suggestions, drop column notes_text, drop column outcome, drop column situation`.execute(
    db,
  );
}
