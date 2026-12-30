import { sql, type Kysely } from "kysely";

/**
 * Trilhas de coleta, mensagens da equipe e auditoria das tabelas do pacote (porte L1; pacote 0184
 * corrigido). Sem a cópia de dados do pacote: as tabelas nascem vazias aqui. A trilha grava quem,
 * quando e o quê, nunca o conteúdo; sem `app.current_actor_user_id` o autor é o Sistema.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`create table radar_tracks (
 organization_id uuid not null references radar_profiles on delete cascade,
 uf text not null check(uf ~ '^[A-Z]{2}$'), modality integer not null check(modality between 1 and 99),
 checkpoint date,scan_end date,page integer not null default 1 check(page>0),
 token uuid,lease_until timestamptz,last_success timestamptz,failures integer not null default 0,
 last_error text,next_run timestamptz not null default now(),
 primary key(organization_id,uf,modality))`.execute(db);
  await sql`create index radar_tracks_due on radar_tracks(organization_id,next_run,uf,modality)`.execute(
    db,
  );
  // `envelope` é cifrado pela chave de mensagens; `cifra_chave` é a versão (mesma forma da 0200).
  await sql`create table team_letters (
 id uuid primary key default gen_random_uuid(),
 seq bigint generated always as identity unique,
 organization_id uuid not null references organizations on delete cascade,
 sender uuid not null references users, recipient uuid not null references users,
 request_id uuid not null, envelope text not null, cifra_chave text not null,
 sent_at timestamptz not null default now(),
 check(sender<>recipient), unique(organization_id,sender,request_id))`.execute(db);
  await sql`create index team_out on team_letters(organization_id,sender,recipient,seq desc)`.execute(
    db,
  );
  await sql`create index team_in on team_letters(organization_id,recipient,sender,seq desc)`.execute(
    db,
  );
  for (const name of ["radar_tracks", "team_letters"]) {
    const table = sql.table(name);
    await sql`alter table ${table} enable row level security`.execute(db);
    await sql`alter table ${table} force row level security`.execute(db);
    await sql`revoke all on ${table} from public,cmcrm_app`.execute(db);
  }
  await sql`create policy tenant on radar_tracks for all to cmcrm_app using(organization_id=current_org_id()) with check(organization_id=current_org_id())`.execute(
    db,
  );
  await sql`grant select,insert,update,delete on radar_tracks to cmcrm_app`.execute(db);
  await sql`create policy participants on team_letters for select to cmcrm_app using
 (organization_id=current_org_id() and nullif(current_setting('app.current_actor_user_id',true),'')::uuid in (sender,recipient))`.execute(
    db,
  );
  await sql`create policy author on team_letters for insert to cmcrm_app with check
 (organization_id=current_org_id() and sender=nullif(current_setting('app.current_actor_user_id',true),'')::uuid
 and exists(select 1 from users u where u.id=recipient and u.organization_id=current_org_id() and u.status='ativo')
 and exists(select 1 from users u where u.id=sender and u.organization_id=current_org_id() and u.status='ativo'))`.execute(
    db,
  );
  // Ocultação e retenção (R11-04/05): só com a operação declarada; o administrador não lê por isso.
  await sql`create policy privacy_read on team_letters for select to cmcrm_app
    using (organization_id=current_org_id() and current_setting('app.privacy_operation',true)='on')`.execute(
    db,
  );
  await sql`create policy privacy_update on team_letters for update to cmcrm_app
    using (organization_id=current_org_id() and current_setting('app.privacy_operation',true)='on')
    with check (organization_id=current_org_id())`.execute(db);
  await sql`grant select,insert on team_letters to cmcrm_app`.execute(db);
  await sql`grant update(envelope,cifra_chave) on team_letters to cmcrm_app`.execute(db);
  await sql`alter table supplier_events add column opportunity_id uuid references opportunities on delete set null`.execute(
    db,
  );
  await sql`create index supplier_ref_approved on supplier_events(organization_id,(proposal->>'reference'),decided_at desc) where state='approved'`.execute(
    db,
  );
  await sql`create index supplier_inbox_active on supplier_inbox(lower(address)) where enabled`.execute(
    db,
  );
  await sql`create index radar_company_tax on companies(organization_id,(regexp_replace(tax_id,'[^0-9]','','g'))) where archived_at is null`.execute(
    db,
  );
  await sql`create trigger audit_radar_pdf_imports after insert or update or delete on radar_pdf_imports for each row execute function audit_log_capture_ext('', 'organization_id,entry_id,sequence,file_no', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_radar_profiles after insert or update or delete on radar_profiles for each row execute function audit_log_capture_ext('profile,token', 'organization_id', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_radar_entries after insert or update or delete on radar_entries for each row execute function audit_log_capture_ext('notice,evidence,fingerprint', '', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_radar_versions after insert or update or delete on radar_versions for each row execute function audit_log_capture_ext('notice,evidence', '', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_supplier_inbox after insert or update or delete on supplier_inbox for each row execute function audit_log_capture_ext('address,domains', 'organization_id', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_supplier_events after insert or update or delete on supplier_events for each row execute function audit_log_capture_ext('proposal,fingerprint,dedupe,message_hash', '', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_radar_tracks after insert or update or delete on radar_tracks for each row execute function audit_log_capture_ext('token', 'organization_id,uf,modality', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_team_letters after insert or update or delete on team_letters for each row execute function audit_log_capture_ext('envelope', '', 'slim')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`do $$begin if exists(select 1 from team_letters) or exists(select 1 from supplier_events where opportunity_id is not null) or exists(select 1 from radar_tracks group by organization_id having count(*)>1) then raise exception 'Preserve as mensagens, vínculos e buscas antes de reverter.';end if; end$$`.execute(
    db,
  );
  for (const name of [
    "radar_pdf_imports",
    "radar_profiles",
    "radar_entries",
    "radar_versions",
    "supplier_inbox",
    "supplier_events",
    "radar_tracks",
    "team_letters",
  ]) {
    await sql`drop trigger ${sql.id("audit_" + name)} on ${sql.table(name)}`.execute(db);
  }
  await sql`drop index radar_company_tax,supplier_inbox_active,supplier_ref_approved`.execute(db);
  await sql`alter table supplier_events drop column opportunity_id`.execute(db);
  await sql`drop table team_letters,radar_tracks`.execute(db);
}
