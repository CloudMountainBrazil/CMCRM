import { sql, type Kysely } from "kysely";

/**
 * Certame, Radar e caixa de fornecedores (porte L1; pacote 0180 corrigido).
 *
 * SEM LEAD DUPLICADO (dono, 30/12/2026). A identidade é do CERTAME (organização, órgão, processo,
 * número, ano), nunca da fonte:
 * - `bids`: um por certame; as chaves são colunas geradas, ninguém grava chave sem normalizar.
 * - `bid_origins`: cada fonte (PNCP, estaduais, manual, arquivo, fornecedores) é uma origem.
 * - `bid_lots`: lotes dentro do certame. `bid_leads`: o único vínculo certame-lead; lead próprio
 *   por lote só com justificativa e autor.
 * - `bid_doubts`: semelhança parcial. O banco abre a dúvida e, enquanto ela não for resolvida como
 *   `diferente`, recusa o segundo lead.
 * Por isso `radar_entries` perde o `lead_id` do pacote e passa a apontar o certame.
 * Nenhuma política de agendador: todo acesso é pela organização.
 */
const tables = [
  "bids",
  "bid_origins",
  "bid_lots",
  "bid_leads",
  "bid_doubts",
  "radar_profiles",
  "radar_entries",
  "radar_versions",
  "supplier_inbox",
  "supplier_events",
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);

  // Sem acento, sem pontuação, sem zero à esquerda; `p_ano` tira o sufixo "/2026" ou "/26".
  await sql`create function bid_key(p_texto text, p_ano integer default null) returns text
    language sql immutable set search_path = pg_catalog as $$
    select nullif(regexp_replace(
             regexp_replace(
               case when p_ano is null then s
                    else regexp_replace(s, '[^a-z0-9]+(' || p_ano || '|' || lpad((p_ano % 100)::text, 2, '0') || ')[^a-z0-9]*$', '')
               end, '[^a-z0-9]', '', 'g'),
             '(^|[a-z])0+(?=[0-9])', '\\1', 'g'), '')
      from (select translate(lower(btrim(p_texto)), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn') as s) t
    $$`.execute(db);
  // Chave frouxa, só para levantar dúvida: apenas os dígitos ("PE 1" e "1").
  await sql`create function bid_digits(p_chave text) returns text
    language sql immutable set search_path = pg_catalog as $$
    select nullif(ltrim(regexp_replace(p_chave, '[^0-9]', '', 'g'), '0'), '')
    $$`.execute(db);

  await sql`create table bids(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 agency_name text not null, agency_tax_id text, process text, number text,
 year integer not null check(year between 1990 and 2200), title text,
 agency_name_key text generated always as (bid_key(agency_name)) stored,
 agency_tax_key text generated always as (nullif(regexp_replace(agency_tax_id, '[^0-9]', '', 'g'), '')) stored,
 process_key text generated always as (bid_key(process, year)) stored,
 number_key text generated always as (bid_key(number, year)) stored,
 merged_into uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(organization_id,id),
 foreign key(organization_id,merged_into) references bids(organization_id,id),
 check(merged_into <> id),
 check(bid_key(agency_name) is not null),
 check(bid_key(process, year) is not null or bid_key(number, year) is not null))`.execute(db);
  // Trava do certame. Identidade incompleta (sem processo ou sem número) nunca se funde sozinha.
  await sql`create unique index bids_identity_tax_uidx on bids(organization_id,agency_tax_key,year,process_key,number_key)
    where agency_tax_key is not null and process_key is not null and number_key is not null and merged_into is null`.execute(
    db,
  );
  await sql`create unique index bids_identity_name_uidx on bids(organization_id,agency_name_key,year,process_key,number_key)
    where agency_tax_key is null and process_key is not null and number_key is not null and merged_into is null`.execute(
    db,
  );
  await sql`create index bids_year_idx on bids(organization_id,year)`.execute(db);

  // Fila por organização e ano: duas gravações simultâneas do mesmo certame passam uma de cada vez.
  await sql`create function bid_lock(p_org uuid, p_ano integer) returns void
    language sql set search_path = pg_catalog as $$
    select pg_advisory_xact_lock(hashtextextended(p_org::text || ':bid:' || p_ano::text, 0))
    $$`.execute(db);

  // O MESMO certame: identidade completa, e órgão igual pelo CNPJ ou, faltando CNPJ num dos lados,
  // pelo nome. Dois CNPJs diferentes nunca são o mesmo órgão. Única fonte da regra (gatilho e app).
  await sql`create function bid_exact(p_org uuid, p_nome text, p_cnpj text, p_processo text, p_numero text, p_ano integer)
    returns setof uuid language sql stable set search_path = pg_catalog, public as $$
    with n as (select bid_key(p_nome) as nome, nullif(regexp_replace(p_cnpj, '[^0-9]', '', 'g'), '') as cnpj,
                      bid_key(p_processo, p_ano) as processo, bid_key(p_numero, p_ano) as numero),
    c as (
      select b.id, coalesce(b.agency_tax_key = n.cnpj, false) as mesmo_cnpj,
             (b.agency_tax_key is null and n.cnpj is null) as ambos_sem
        from bids b, n
       where b.organization_id = p_org and b.year = p_ano and b.merged_into is null
         and b.process_key = n.processo and b.number_key = n.numero
         and (b.agency_tax_key = n.cnpj
              or ((b.agency_tax_key is null or n.cnpj is null) and b.agency_name_key = n.nome)))
    select id from c where mesmo_cnpj or ambos_sem
    union all
    select id from c
     where not exists (select 1 from c where mesmo_cnpj or ambos_sem) and (select count(*) from c) = 1
    $$`.execute(db);

  await sql`create function bid_before_write() returns trigger
    language plpgsql set search_path = pg_catalog, public as $$
  begin
    perform bid_lock(new.organization_id, new.year);
    if tg_op = 'UPDATE' then
      new.updated_at = now();
    elsif new.merged_into is null and coalesce(current_setting('app.certame_import', true), '') <> 'on'
      and exists(select 1 from bid_exact(new.organization_id, new.agency_name, new.agency_tax_id,
                                         new.process, new.number, new.year)) then
      raise exception 'certame já cadastrado' using errcode = 'unique_violation';
    end if;
    return new;
  end $$`.execute(db);
  await sql`create trigger bid_before_write before insert or update of agency_name,agency_tax_id,process,number,year,merged_into
    on bids for each row execute function bid_before_write()`.execute(db);

  await sql`create table bid_doubts(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 bid_id uuid not null, other_bid_id uuid not null,
 state text not null default 'pendente' check(state in ('pendente','mesma','diferente')),
 decided_by uuid references users, decided_at timestamptz, created_at timestamptz not null default now(),
 check(bid_id <> other_bid_id), unique(organization_id,bid_id,other_bid_id),
 check((state = 'pendente') = (decided_at is null)),
 foreign key(organization_id,bid_id) references bids(organization_id,id) on delete cascade,
 foreign key(organization_id,other_bid_id) references bids(organization_id,id) on delete cascade)`.execute(
    db,
  );
  await sql`create index bid_doubts_other_idx on bid_doubts(organization_id,other_bid_id)`.execute(
    db,
  );

  // Semelhança parcial: (a) mesmo órgão e mesmo processo ou número; (b) órgão escrito de outro modo,
  // sem CNPJ num dos lados, com processo e número iguais. Sempre no mesmo ano.
  await sql`create function bid_after_write() returns trigger
    language plpgsql set search_path = pg_catalog, public as $$
  begin
    if new.merged_into is null and coalesce(current_setting('app.certame_import', true), '') <> 'on' then
      insert into bid_doubts(organization_id, bid_id, other_bid_id)
      select new.organization_id, new.id, b.id from bids b
       where b.organization_id = new.organization_id and b.year = new.year and b.id <> new.id
         and b.merged_into is null
         and ((coalesce(b.agency_tax_key = new.agency_tax_key, false) or b.agency_name_key = new.agency_name_key)
                and (bid_digits(b.process_key) = bid_digits(new.process_key)
                     or bid_digits(b.number_key) = bid_digits(new.number_key))
              or (b.agency_tax_key is null or new.agency_tax_key is null)
                 and bid_digits(b.process_key) = bid_digits(new.process_key)
                 and bid_digits(b.number_key) = bid_digits(new.number_key))
         and not exists(select 1 from bid_doubts d where d.organization_id = new.organization_id
                          and d.bid_id = b.id and d.other_bid_id = new.id)
      on conflict do nothing;
    end if;
    return null;
  end $$`.execute(db);
  await sql`create trigger bid_after_write after insert or update of agency_name,agency_tax_id,process,number,year
    on bids for each row execute function bid_after_write()`.execute(db);

  await sql`create table bid_origins(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 bid_id uuid not null,
 source text not null check(source in ('pncp','rs','pb','pe','ba','rj','es','manual','arquivo','fornecedores')),
 external_ref text not null check(btrim(external_ref) <> ''), created_at timestamptz not null default now(),
 unique(organization_id,source,external_ref),
 foreign key(organization_id,bid_id) references bids(organization_id,id) on delete cascade)`.execute(
    db,
  );
  await sql`create index bid_origins_bid_idx on bid_origins(organization_id,bid_id)`.execute(db);

  await sql`create table bid_lots(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 bid_id uuid not null, lot text not null, title text,
 lot_key text generated always as (bid_key(lot)) stored, created_at timestamptz not null default now(),
 check(bid_key(lot) is not null), unique(organization_id,bid_id,lot_key), unique(organization_id,bid_id,id),
 foreign key(organization_id,bid_id) references bids(organization_id,id) on delete cascade)`.execute(
    db,
  );

  await sql`create table bid_leads(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 bid_id uuid not null, lot_id uuid, lead_id uuid not null references leads on delete cascade,
 separation_reason text, separated_by uuid references users, created_at timestamptz not null default now(),
 check((lot_id is null) = (separation_reason is null) and (lot_id is null) = (separated_by is null)),
 check(btrim(separation_reason) <> ''),
 unique(organization_id,lead_id),
 foreign key(organization_id,bid_id) references bids(organization_id,id) on delete cascade,
 foreign key(organization_id,bid_id,lot_id) references bid_lots(organization_id,bid_id,id) on delete cascade)`.execute(
    db,
  );
  await sql`create unique index bid_leads_bid_uidx on bid_leads(organization_id,bid_id) where lot_id is null`.execute(
    db,
  );
  await sql`create unique index bid_leads_lot_uidx on bid_leads(organization_id,lot_id) where lot_id is not null`.execute(
    db,
  );
  await sql`create index bid_leads_lead_idx on bid_leads(lead_id)`.execute(db);

  await sql`create function bid_lead_guard() returns trigger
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
        join bid_leads l on l.organization_id = d.organization_id
          and l.bid_id = case when d.bid_id = new.bid_id then d.other_bid_id else d.bid_id end
       where d.organization_id = new.organization_id and d.state <> 'diferente'
         and new.bid_id in (d.bid_id, d.other_bid_id))) then
      raise exception 'pode ser a mesma licitação de um lead que já existe' using errcode = 'unique_violation';
    end if;
    return new;
  end $$`.execute(db);
  await sql`create trigger bid_lead_guard before insert or update of bid_id,lead_id
    on bid_leads for each row execute function bid_lead_guard()`.execute(db);

  await sql`create table radar_profiles(
 organization_id uuid primary key references organizations on delete cascade,
 profile jsonb not null, revision integer not null default 1, enabled boolean not null default false,
 updated_by uuid not null references users, next_run timestamptz not null default now(),
 checkpoint date, scan_end date, page integer not null default 1 check(page>0),
 token uuid, lease_until timestamptz, last_success timestamptz, failures integer not null default 0,
 last_error text, updated_at timestamptz not null default now())`.execute(db);
  await sql`create table radar_entries(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references organizations on delete cascade,
 bid_id uuid not null,
 control text not null, notice jsonb not null, evidence jsonb not null, fingerprint text not null,
 classification text not null check(classification in ('lead','revisao','radar','arquivo')),
 decision text check(decision in ('aceitar','recusar')), decided_by uuid references users, decided_at timestamptz,
 owner_id uuid references users,
 sequence integer not null default 1, profile_revision integer not null,
 checked_at timestamptz not null default now(), changed_at timestamptz not null default now(),
 unique(organization_id,control),unique(organization_id,id),
 foreign key(organization_id,bid_id) references bids(organization_id,id))`.execute(db);
  await sql`create index radar_queue_idx on radar_entries(organization_id,owner_id,classification,changed_at desc)`.execute(
    db,
  );
  await sql`create index radar_entries_bid_idx on radar_entries(organization_id,bid_id)`.execute(
    db,
  );
  await sql`create table radar_versions(
 id uuid not null default gen_random_uuid() unique,
 organization_id uuid not null,entry_id uuid not null, sequence integer not null,
 notice jsonb not null, evidence jsonb not null, created_at timestamptz not null default now(),
 primary key(organization_id,entry_id,sequence),foreign key(organization_id,entry_id) references radar_entries(organization_id,id) on delete cascade)`.execute(
    db,
  );
  await sql`create table supplier_inbox(
 organization_id uuid primary key references organizations on delete cascade, address text not null,
 domains text[] not null, enabled boolean not null default false, updated_by uuid not null references users,
 updated_at timestamptz not null default now())`.execute(db);
  await sql`create table supplier_events(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references organizations on delete cascade,
 dedupe text not null, fingerprint text not null, owner_id uuid references users, proposal jsonb not null,
 state text not null default 'pending' check(state in ('pending','rejected','approved')),
 created_at timestamptz not null default now(), decided_at timestamptz, decided_by uuid references users,
 bid_id uuid,
 lead_id uuid references leads on delete set null, task_id uuid references tasks on delete set null,
 unique(organization_id,dedupe),
 foreign key(organization_id,bid_id) references bids(organization_id,id))`.execute(db);
  await sql`create index supplier_review_idx on supplier_events(organization_id,owner_id,state,created_at desc)`.execute(
    db,
  );

  for (const table of tables) {
    const t = sql.table(table);
    await sql`alter table ${t} enable row level security`.execute(db);
    await sql`alter table ${t} force row level security`.execute(db);
    await sql`revoke all on ${t} from public,cmcrm_app`.execute(db);
    await sql`grant select,insert on ${t} to cmcrm_app`.execute(db);
    if (table !== "radar_versions") {
      await sql`create policy tenant on ${t} for all to cmcrm_app using (organization_id=current_org_id()) with check(organization_id=current_org_id())`.execute(
        db,
      );
    }
  }
  await sql`grant update(agency_name,agency_tax_id,process,number,year,title,merged_into,updated_at) on bids to cmcrm_app`.execute(
    db,
  );
  await sql`grant update(bid_id) on bid_origins to cmcrm_app`.execute(db);
  await sql`grant update(title) on bid_lots to cmcrm_app`.execute(db);
  await sql`grant update(separation_reason) on bid_leads to cmcrm_app`.execute(db);
  await sql`grant update(state,decided_by,decided_at) on bid_doubts to cmcrm_app`.execute(db);
  for (const table of ["radar_profiles", "radar_entries", "supplier_inbox", "supplier_events"]) {
    await sql`grant update on ${sql.table(table)} to cmcrm_app`.execute(db);
  }
  // Versão é história: só a operação de privacidade reescreve o texto (R5-04, R11-05).
  await sql`create policy tenant_read on radar_versions for select to cmcrm_app using (organization_id=current_org_id())`.execute(
    db,
  );
  await sql`create policy tenant_insert on radar_versions for insert to cmcrm_app with check (organization_id=current_org_id())`.execute(
    db,
  );
  await sql`create policy privacy_update on radar_versions for update to cmcrm_app
    using (organization_id=current_org_id() and current_setting('app.privacy_operation',true)='on')
    with check (organization_id=current_org_id())`.execute(db);
  await sql`grant update(notice,evidence) on radar_versions to cmcrm_app`.execute(db);

  await sql`create trigger audit_bids after insert or update or delete on bids for each row execute function audit_log_capture_ext('', '', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_bid_origins after insert or update or delete on bid_origins for each row execute function audit_log_capture_ext('', '', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_bid_lots after insert or update or delete on bid_lots for each row execute function audit_log_capture_ext('', '', 'slim')`.execute(
    db,
  );
  await sql`create trigger audit_bid_leads after insert or update or delete on bid_leads for each row execute function audit_log_capture_ext('separation_reason', '')`.execute(
    db,
  );
  await sql`create trigger audit_bid_doubts after insert or update or delete on bid_doubts for each row execute function audit_log_capture_ext('', '')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [...tables].reverse()) {
    const q = await sql<{
      populated: boolean;
    }>`select exists(select 1 from ${sql.table(table)}) populated`.execute(db);
    if (q.rows[0]?.populated)
      throw new Error("Há dados no Radar. Preserve o histórico e reverta apenas a aplicação.");
    await sql`drop table ${sql.table(table)}`.execute(db);
  }
  await sql`drop function bid_lead_guard(), bid_after_write(), bid_before_write(), bid_exact(uuid,text,text,text,text,integer), bid_lock(uuid,integer), bid_digits(text), bid_key(text,integer)`.execute(
    db,
  );
}
