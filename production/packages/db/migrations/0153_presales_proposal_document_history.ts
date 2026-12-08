import { Kysely, sql } from "kysely";

/**
 * CRM-FINAL3 (dono, 07/12/2026, "abas atualizadas (BOM, preço)") — a MESMA versão de proposta do
 * Pre-Sales pode trocar o documento (novo sha256) enquanto o CRM não enviou a proposta ao cliente.
 * O documento anterior NÃO se perde: cada substituição grava aqui uma linha com o sha256, o nome,
 * o tipo, o tamanho e a chave de armazenamento do que foi substituído. O arquivo guardado também
 * fica no disco (a chave é nova a cada upload).
 *
 * Reversão: `down()` remove a tabela (a trilha de substituições se perde; as propostas ficam).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create table presales_proposal_document_history (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references organizations(id) on delete cascade,
    provenance_id uuid not null references presales_proposal_provenance(id) on delete cascade,
    document_filename text,
    document_mime_type text,
    document_size_bytes bigint,
    document_sha256 text,
    document_storage_key text,
    replaced_by_sha256 text,
    replaced_at timestamptz not null default now()
  )`.execute(db);
  await sql`create index presales_proposal_document_history_prov_idx on presales_proposal_document_history (organization_id, provenance_id, replaced_at)`.execute(
    db,
  );
  await sql`alter table presales_proposal_document_history enable row level security`.execute(db);
  await sql`alter table presales_proposal_document_history force row level security`.execute(db);
  await sql`create policy presales_proposal_document_history_select on presales_proposal_document_history for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_proposal_document_history_insert on presales_proposal_document_history for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  // Trilha: sem update nem delete para o app.
  await sql`grant select, insert on presales_proposal_document_history to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table presales_proposal_document_history`.execute(db);
}
