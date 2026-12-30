import { sql, type Kysely } from "kysely";

/**
 * Revisão privada de documento e tempos de resposta (porte L1; pacote 0181 corrigido).
 * `first_response_at` NÃO é preenchido por mudança interna de status: o parecer de 30/12 diz que
 * ação interna não é resposta. O gatilho só marca o início da atribuição e zera na troca de
 * responsável; a resposta confirmada ao cliente é gravada pelo lote L12.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`create table document_reviews (
 document_id uuid primary key references documents on delete cascade,
 id uuid not null default gen_random_uuid() unique,
 organization_id uuid not null references organizations on delete cascade,
 author_id uuid not null references users on delete cascade,checksum text not null,version integer not null check(version>0),
 edits jsonb not null check(jsonb_typeof(edits)='object'),saved_at timestamptz not null default now())`.execute(
    db,
  );
  await sql`create index document_reviews_author_idx on document_reviews(organization_id,author_id)`.execute(
    db,
  );
  await sql`alter table document_reviews enable row level security`.execute(db);
  await sql`alter table document_reviews force row level security`.execute(db);
  await sql`create policy private_review on document_reviews for all to cmcrm_app using(
  organization_id=current_org_id() and author_id=nullif(current_setting('app.current_actor_user_id',true),'')::uuid
 ) with check(organization_id=current_org_id() and author_id=nullif(current_setting('app.current_actor_user_id',true),'')::uuid)`.execute(
    db,
  );
  // Ocultação do titular (R11-05): alcança o texto sem ser o autor, só com a operação declarada.
  await sql`create policy privacy_read on document_reviews for select to cmcrm_app
    using (organization_id=current_org_id() and current_setting('app.privacy_operation',true)='on')`.execute(
    db,
  );
  await sql`create policy privacy_update on document_reviews for update to cmcrm_app
    using (organization_id=current_org_id() and current_setting('app.privacy_operation',true)='on')
    with check (organization_id=current_org_id())`.execute(db);
  await sql`revoke all on document_reviews from public,cmcrm_app`.execute(db);
  await sql`grant select,insert,update,delete on document_reviews to cmcrm_app`.execute(db);
  await sql`create trigger audit_document_reviews after insert or update or delete on document_reviews for each row execute function audit_log_capture_ext('edits,checksum', '', 'slim')`.execute(
    db,
  );
  await sql`alter table tasks add column assignment_started_at timestamptz,add column first_response_at timestamptz`.execute(
    db,
  );
  await sql`create function cmcrm_task_response() returns trigger language plpgsql set search_path=pg_catalog as $$
 begin
  if tg_op='INSERT' or new.assignee_user_id is distinct from old.assignee_user_id then
   new.assignment_started_at=case when new.assignee_user_id is not null then statement_timestamp() end;
   new.first_response_at=null;
  else
   new.assignment_started_at=old.assignment_started_at;
  end if;
  return new;
 end $$`.execute(db);
  await sql`create trigger task_response before insert or update on tasks for each row execute function cmcrm_task_response()`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`do $$begin if exists(select 1 from document_reviews) or exists(select 1 from tasks where assignment_started_at is not null) then raise exception 'Preserve as revisões e o histórico de resposta'; end if; end$$`.execute(
    db,
  );
  await sql`drop trigger task_response on tasks`.execute(db);
  await sql`drop function cmcrm_task_response()`.execute(db);
  await sql`alter table tasks drop column assignment_started_at,drop column first_response_at`.execute(
    db,
  );
  await sql`drop table document_reviews`.execute(db);
}
