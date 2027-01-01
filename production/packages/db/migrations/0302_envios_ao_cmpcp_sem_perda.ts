import { sql, type Kysely } from "kysely";

/**
 * LOTE17: nenhum envio ao CMPCP se perde. Só acrescenta.
 *
 * - `presales_update_sends`: a fila das atualizações de demanda (antes só existiam nos argumentos do
 *   workflow). O corpo sai quando o CMPCP confirma; a identidade fica.
 * - `purge_pending_id`: alvo de expurgo ainda não confirmado pelo CMPCP.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`create table presales_update_sends (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references organizations on delete cascade,
    demand_id uuid not null references presales_demands on delete cascade,
    idempotency_key text not null,
    body jsonb,
    send_error text,
    refused boolean not null default false,
    created_at timestamptz not null default now(),
    sent_at timestamptz,
    unique (organization_id, idempotency_key))`.execute(db);
  await sql`create index presales_update_sends_abertas on presales_update_sends
    (organization_id, demand_id) where sent_at is null`.execute(db);
  await sql`alter table presales_update_sends enable row level security`.execute(db);
  await sql`alter table presales_update_sends force row level security`.execute(db);
  await sql`revoke all on presales_update_sends from public, cmcrm_app`.execute(db);
  await sql`create policy tenant on presales_update_sends for all to cmcrm_app
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert on presales_update_sends to cmcrm_app`.execute(db);
  await sql`grant update (body, send_error, refused, sent_at) on presales_update_sends to cmcrm_app`.execute(
    db,
  );
  await sql`create trigger audit_presales_update_sends after insert or update or delete
    on presales_update_sends for each row
    execute function audit_log_capture_ext('body,send_error,idempotency_key', '', 'slim')`.execute(
    db,
  );
  await sql`alter table presales_demand_documents add column purge_pending_id uuid`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`do $$begin if exists(select 1 from presales_update_sends where sent_at is null)
    or exists(select 1 from presales_demand_documents where purge_pending_id is not null)
    then raise exception 'Há envios ao CMPCP pendentes: a volta os perderia.'; end if; end$$`.execute(
    db,
  );
  await sql`alter table presales_demand_documents drop column purge_pending_id`.execute(db);
  await sql`drop table presales_update_sends`.execute(db);
}
