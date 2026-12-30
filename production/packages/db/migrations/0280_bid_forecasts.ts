import { sql, type Kysely } from "kysely";

/**
 * R3-9C-A05: a previsão comercial (`opportunities.expected_close_date`) é uma data distinta da
 * sessão e do prazo de proposta. Aqui fica o que o edital derivou nela, para recalcular só o que
 * ainda é da fonte: o que o BDM escreveu vira `manual` e não é mais tocado. Só acrescenta.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`create table bid_forecasts(
 opportunity_id uuid primary key references opportunities on delete cascade,
 organization_id uuid not null references organizations on delete cascade,
 bid_id uuid not null, derived date, manual boolean not null default false,
 updated_at timestamptz not null default now(),
 foreign key(organization_id,bid_id) references bids(organization_id,id) on delete cascade)`.execute(
    db,
  );
  await sql`create index bid_forecasts_bid_idx on bid_forecasts(organization_id,bid_id)`.execute(
    db,
  );
  await sql`alter table bid_forecasts enable row level security`.execute(db);
  await sql`alter table bid_forecasts force row level security`.execute(db);
  await sql`revoke all on bid_forecasts from public,cmcrm_app`.execute(db);
  await sql`create policy tenant on bid_forecasts for all to cmcrm_app using (organization_id=current_org_id()) with check (organization_id=current_org_id())`.execute(
    db,
  );
  await sql`grant select,insert on bid_forecasts to cmcrm_app`.execute(db);
  await sql`grant update(bid_id,derived,manual,updated_at) on bid_forecasts to cmcrm_app`.execute(
    db,
  );
  await sql`create trigger audit_bid_forecasts after insert or update or delete on bid_forecasts for each row execute function audit_log_capture_ext('', 'organization_id,opportunity_id', 'slim')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table bid_forecasts`.execute(db);
}
