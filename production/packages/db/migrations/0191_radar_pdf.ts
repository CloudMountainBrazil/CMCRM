import { sql, type Kysely } from "kysely";
export async function up(db: Kysely<unknown>) {
  await sql`set local lock_timeout='5s'`.execute(db);
  await sql`create table radar_pdf_imports(
 organization_id uuid not null, entry_id uuid not null, sequence int not null,file_no int not null check(file_no>0),
 document_id uuid not null references documents on delete cascade, actor_id uuid references users on delete set null,
 checksum text not null, created_at timestamptz not null default now(),
 foreign key (organization_id,entry_id,sequence) references radar_versions(organization_id,entry_id,sequence) on delete cascade,
 primary key(organization_id,entry_id,sequence,file_no))`.execute(db);
  await sql`create index radar_pdf_document_idx on radar_pdf_imports (document_id)`.execute(db);
  await sql`alter table radar_pdf_imports enable row level security`.execute(db);
  await sql`alter table radar_pdf_imports force row level security`.execute(db);
  await sql`create policy tenant on radar_pdf_imports for all to cmcrm_app using (organization_id=current_org_id()) with check (organization_id=current_org_id())`.execute(
    db,
  );
  await sql`revoke all on radar_pdf_imports from public,cmcrm_app`.execute(db);
  await sql`grant select,insert on radar_pdf_imports to cmcrm_app`.execute(db);
}
export async function down(db: Kysely<unknown>) {
  await sql`do $$begin if exists(select 1 from radar_pdf_imports) then raise exception 'Preserve as importações do PNCP'; end if; end$$`.execute(
    db,
  );
  await sql`drop table radar_pdf_imports`.execute(db);
}
