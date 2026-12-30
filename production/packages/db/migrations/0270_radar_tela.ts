import { sql, type Kysely } from "kysely";

/**
 * L9 (Radar, tela). Só acrescenta:
 * - `bid_merges`: cada junção de pares (e de lead manual com o do Radar), com o que foi movido,
 *   para poder desfazer. A certame absorvido continua existindo (`merged_into`).
 * - `bid_reminders`: lembretes pelas datas do edital. Data ajustada à mão não é recalculada.
 * - `bid_lot_values`: valor comercial por lote; a chave única impede contar o lote duas vezes.
 * - `bid_exact` passa a seguir o certame absorvido até quem o absorveu.
 * - `bid_lead_guard` ignora o certame absorvido (o lead dele foi arquivado).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);

  await sql`create table bid_merges(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 doubt_id uuid references bid_doubts on delete set null,
 from_bid_id uuid, into_bid_id uuid not null,
 from_lead_id uuid references leads on delete set null, into_lead_id uuid references leads on delete set null,
 moved jsonb not null default '{}'::jsonb,
 merged_by uuid not null references users, merged_at timestamptz not null default now(),
 undone_by uuid references users, undone_at timestamptz,
 foreign key(organization_id,into_bid_id) references bids(organization_id,id) on delete cascade,
 foreign key(organization_id,from_bid_id) references bids(organization_id,id) on delete cascade)`.execute(
    db,
  );
  await sql`create index bid_merges_org_idx on bid_merges(organization_id, merged_at desc)`.execute(
    db,
  );

  await sql`create table bid_reminders(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 bid_id uuid not null,
 kind text not null check(kind in ('proposta','abertura','sessao')),
 due_at timestamptz not null, manual boolean not null default false,
 state text not null default 'ativo' check(state in ('ativo','suspenso','cancelado')),
 notified_days integer, updated_by uuid references users, updated_at timestamptz not null default now(),
 unique(organization_id,bid_id,kind),
 foreign key(organization_id,bid_id) references bids(organization_id,id) on delete cascade)`.execute(
    db,
  );

  await sql`create table bid_lot_values(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 bid_id uuid not null, item integer not null check(item > 0),
 opportunity_id uuid not null references opportunities on delete cascade,
 value numeric(18,2) not null check(value >= 0), created_at timestamptz not null default now(),
 unique(organization_id,bid_id,item),
 foreign key(organization_id,bid_id) references bids(organization_id,id) on delete cascade)`.execute(
    db,
  );
  await sql`create index bid_lot_values_opp_idx on bid_lot_values(opportunity_id)`.execute(db);

  await sql`alter table radar_entries add column acknowledged_sequence integer not null default 1,
    add column acknowledged_by uuid references users, add column acknowledged_at timestamptz`.execute(
    db,
  );

  for (const table of ["bid_merges", "bid_reminders", "bid_lot_values"]) {
    const t = sql.table(table);
    await sql`alter table ${t} enable row level security`.execute(db);
    await sql`alter table ${t} force row level security`.execute(db);
    await sql`revoke all on ${t} from public,cmcrm_app`.execute(db);
    await sql`create policy tenant on ${t} for all to cmcrm_app using (organization_id=current_org_id()) with check (organization_id=current_org_id())`.execute(
      db,
    );
    await sql`grant select,insert on ${t} to cmcrm_app`.execute(db);
  }
  await sql`grant update(undone_by,undone_at) on bid_merges to cmcrm_app`.execute(db);
  await sql`grant update(due_at,manual,state,notified_days,updated_by,updated_at) on bid_reminders to cmcrm_app`.execute(
    db,
  );
  await sql`grant delete on bid_lot_values to cmcrm_app`.execute(db);
  await sql`grant update(bid_id) on bid_leads to cmcrm_app`.execute(db);

  await sql`create trigger audit_bid_merges after insert or update or delete on bid_merges for each row execute function audit_log_capture_ext('', '')`.execute(
    db,
  );
  await sql`create trigger audit_bid_reminders after insert or update of due_at,manual,state or delete on bid_reminders for each row execute function audit_log_capture_ext('', '', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_bid_lot_values after insert or update or delete on bid_lot_values for each row execute function audit_log_capture_ext('', '', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_radar_decision after update of decision, acknowledged_sequence on radar_entries
    for each row when (old.decision is distinct from new.decision or old.acknowledged_sequence is distinct from new.acknowledged_sequence)
    execute function audit_log_capture_ext('notice,evidence,fingerprint', '', 'slim')`.execute(db);

  await sql`create or replace function bid_exact(p_org uuid, p_nome text, p_cnpj text, p_processo text, p_numero text, p_ano integer)
    returns setof uuid language sql stable set search_path = pg_catalog, public as $$
    with n as (select bid_key(p_nome) as nome, nullif(regexp_replace(p_cnpj, '[^0-9]', '', 'g'), '') as cnpj,
                      bid_key(p_processo, p_ano) as processo, bid_key(p_numero, p_ano) as numero),
    c as (
      select coalesce(b.merged_into, b.id) as id, coalesce(b.agency_tax_key = n.cnpj, false) as mesmo_cnpj,
             (b.agency_tax_key is null and n.cnpj is null) as ambos_sem
        from bids b, n
       where b.organization_id = p_org and b.year = p_ano
         and b.process_key = n.processo and b.number_key = n.numero
         and (b.agency_tax_key = n.cnpj
              or ((b.agency_tax_key is null or n.cnpj is null) and b.agency_name_key = n.nome))),
    fortes as (select distinct id from c where mesmo_cnpj or ambos_sem)
    select id from fortes
    union all
    select min(id::text)::uuid from c
     where not exists (select 1 from fortes) having count(distinct id) = 1
    $$`.execute(db);

  await sql`create or replace function bid_lead_guard() returns trigger
    language plpgsql set search_path = pg_catalog, public as $$
  declare v_ano integer; v_fundido uuid;
  begin
    select year, merged_into into v_ano, v_fundido from bids where id = new.bid_id;
    perform bid_lock(new.organization_id, v_ano);
    -- A chave estrangeira ignora RLS: o lead precisa ser visível para quem grava.
    if not exists(select 1 from leads where id = new.lead_id and organization_id = new.organization_id) then
      raise exception 'lead não encontrado' using errcode = 'foreign_key_violation';
    end if;
    if coalesce(current_setting('app.certame_import', true), '') <> 'on' and (v_fundido is not null or exists(
      select 1 from bid_doubts d
        join bids o on o.id = case when d.bid_id = new.bid_id then d.other_bid_id else d.bid_id end
        join bid_leads l on l.organization_id = d.organization_id and l.bid_id = o.id
       where d.organization_id = new.organization_id and d.state <> 'diferente'
         and new.bid_id in (d.bid_id, d.other_bid_id) and o.merged_into is null and l.id <> new.id)) then
      raise exception 'pode ser a mesma licitação de um lead que já existe' using errcode = 'unique_violation';
    end if;
    return new;
  end $$`.execute(db);

  await sql`update leads set origin = 'licitacao'
    where origin = 'integracao' and id in (select lead_id from bid_leads)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`do $$begin if exists (select 1 from bid_merges) or exists (select 1 from bid_lot_values)
    then raise exception 'Há junções ou valores por lote; reverta apenas a aplicação.'; end if; end$$`.execute(
    db,
  );
  await sql`drop trigger audit_radar_decision on radar_entries`.execute(db);
  await sql`drop table bid_merges, bid_reminders, bid_lot_values`.execute(db);
  await sql`alter table radar_entries drop column acknowledged_sequence, drop column acknowledged_by, drop column acknowledged_at`.execute(
    db,
  );
  await sql`revoke update(bid_id) on bid_leads from cmcrm_app`.execute(db);
}
