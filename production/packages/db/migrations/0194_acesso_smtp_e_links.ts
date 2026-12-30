import { sql, type Kysely } from "kysely";

/**
 * R1-05 / R1-06 (30/12/2026). O servidor de envio da organização deixa de exigir IMAP (a linha
 * `user_id is null` vira só SMTP; as já gravadas ficam como estão) e nasce a tabela dos links de
 * acesso: recuperação de senha e convite. Só o hash do link é guardado, e nem ele vai à trilha.
 *
 * `installation_outbound_mail` responde à tela de entrada, sem sessão, se a instalação tem envio de
 * e-mail. É mantida por gatilho e só guarda o id da conexão: nenhuma leitura entre organizações.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table integration_custom_email_connections
    alter column imap_host drop not null,
    alter column imap_port drop not null,
    alter column imap_use_tls drop not null`.execute(db);

  await sql`create table account_access_links (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references organizations(id) on delete cascade,
    user_id uuid not null references users(id) on delete cascade,
    purpose text not null check (purpose in ('recuperacao', 'convite')),
    token_hash text not null unique,
    email_hash text not null,
    expires_at timestamptz not null,
    used_at timestamptz,
    revoked_at timestamptz,
    created_at timestamptz not null default now()
  )`.execute(db);
  await sql`create index account_access_links_user on account_access_links (user_id, purpose)`.execute(
    db,
  );
  await sql`alter table account_access_links enable row level security`.execute(db);
  await sql`alter table account_access_links force row level security`.execute(db);
  await sql`create policy account_access_links_tenant on account_access_links using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on account_access_links to cmcrm_app`.execute(db);
  await sql`create trigger audit_account_access_links after insert or update or delete on account_access_links for each row execute function audit_log_capture_omit('token_hash', 'email_hash')`.execute(
    db,
  );

  await sql`create table installation_outbound_mail (connection_id uuid primary key)`.execute(db);
  await sql`grant select on installation_outbound_mail to cmcrm_app`.execute(db);
  await sql`
    create function installation_outbound_mail_sync() returns trigger as $$
    begin
      if tg_op = 'INSERT' and new.user_id is null then
        insert into public.installation_outbound_mail values (new.id) on conflict do nothing;
      elsif tg_op = 'DELETE' and old.user_id is null then
        delete from public.installation_outbound_mail where connection_id = old.id;
      end if;
      return null;
    end
    $$ language plpgsql security definer set search_path = pg_catalog, public
  `.execute(db);
  await sql`create trigger installation_outbound_mail_sync after insert or delete on integration_custom_email_connections for each row execute function installation_outbound_mail_sync()`.execute(
    db,
  );
  // As conexões já gravadas: a política de leitura do agendador (0017) vale só nesta transação.
  await sql`select set_config('app.is_scheduler', 'true', true)`.execute(db);
  await sql`insert into installation_outbound_mail select id from integration_custom_email_connections where user_id is null`.execute(
    db,
  );
  await sql`select set_config('app.is_scheduler', 'false', true)`.execute(db);
}

/** O NOT NULL do IMAP não volta: linhas só-SMTP gravadas depois o violariam. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger installation_outbound_mail_sync on integration_custom_email_connections`.execute(
    db,
  );
  await sql`drop function installation_outbound_mail_sync()`.execute(db);
  await sql`drop table installation_outbound_mail`.execute(db);
  await sql`drop table account_access_links`.execute(db);
}
