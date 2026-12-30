import { sql, type Kysely } from "kysely";

/**
 * O próprio documento é a origem do rascunho; a RLS continua a de `documents` (porte L1, F07).
 * `lead_id` e o índice `documents_lead_id_idx` nascem aqui, com a mesma forma da 0195, que passou a
 * aceitar os dois já existentes. Sem `on delete set null`: o anexo não perde o vínculo em silêncio.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table documents
    add column lead_id uuid references leads(id),
    add column draft_state text,
    add column draft_fields jsonb,
    add column draft_receipt text,
    add column dispatch_due_at timestamptz,
    add constraint documents_draft_state_check check (
      draft_state is null or (
        lead_id is null and (
          (draft_state in ('analisando','revisao','manual') and opportunity_id is null and company_id is null and draft_receipt is null)
          or (draft_state = 'criada' and draft_receipt is not null)
        )
      )
    )`.execute(db);
  await sql`create index documents_lead_id_idx on documents (lead_id) where lead_id is not null`.execute(
    db,
  );
  await sql`create index documents_dispatch_idx on documents (organization_id,dispatch_due_at) where dispatch_due_at is not null`.execute(
    db,
  );
  await sql`create unique index documents_active_draft_uidx on documents (organization_id,uploaded_by_user_id,checksum_sha256)
    where draft_state in ('analisando','revisao','manual') and archived_at is null and status not in ('infectado','falha')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table documents drop constraint documents_draft_state_check`.execute(db);
  await sql`alter table documents drop column lead_id, drop column draft_state, drop column draft_fields, drop column draft_receipt, drop column dispatch_due_at`.execute(
    db,
  );
}
