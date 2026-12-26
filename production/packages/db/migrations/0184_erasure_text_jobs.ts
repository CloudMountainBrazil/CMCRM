import { sql, type Kysely } from "kysely";

/**
 * Esquecimento com volume: trabalho em lotes (`erasure_text_jobs`) e a versão já limpa do envelope
 * de demanda ainda não entregue (`erasure_demand_envelopes`), aplicada por gatilho na entrega.
 * `presales_demands.discarded_at` marca a demanda que falhou e foi descartada. Só aditiva. Nenhuma das duas tem gatilho de auditoria, de propósito.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table presales_demands add column discarded_at timestamptz`.execute(db);
  await sql`
    create table erasure_text_jobs (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      subject_kind text not null check (subject_kind in ('pessoa', 'lead', 'usuario')),
      subject_id uuid not null,
      actor_user_id uuid,
      status text not null default 'pendente'
        check (status in ('pendente', 'andando', 'concluido', 'incompleto', 'falhou')),
      step integer not null default 0,
      after_id text,
      spec jsonb,
      state jsonb not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      finished_at timestamptz
    )`.execute(db);
  await sql`create index erasure_text_jobs_org_idx on erasure_text_jobs (organization_id)`.execute(
    db,
  );
  await sql`
    create table erasure_demand_envelopes (
      demand_id uuid primary key references presales_demands(id) on delete cascade,
      organization_id uuid not null references organizations(id) on delete cascade,
      envelope jsonb not null,
      ref uuid
    )`.execute(db);
  for (const [t, politica] of [
    ["erasure_text_jobs", "erasure_text_jobs_app"],
    ["erasure_demand_envelopes", "erasure_demand_envelopes_app"],
  ] as const) {
    await sql`alter table ${sql.table(t)} enable row level security`.execute(db);
    await sql`alter table ${sql.table(t)} force row level security`.execute(db);
    await sql`create policy ${sql.ref(politica)} on ${sql.table(t)} for all
      using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
      db,
    );
  }
  await sql`grant select, insert, update on erasure_text_jobs to cmcrm_app`.execute(db);
  await sql`grant select, insert, update, delete on erasure_demand_envelopes to cmcrm_app`.execute(
    db,
  );
  // Máscara da trilha: não há variável de sessão que a ligue. A autorização é uma linha por
  // transação, que só as funções abaixo (do dono do esquema) gravam, e o COMMIT confere que o
  // cadastro foi mesmo anonimizado e que o pedido ou o trabalho citado existe.
  await sql`
    create table erasure_mask_grants (
      txid bigint not null,
      subject_id uuid not null,
      kind text not null check (kind in ('pedido', 'trabalho', 'titular', 'entrega')),
      ref uuid not null,
      aberta boolean not null default true,
      primary key (txid, subject_id)
    )`.execute(db);
  await sql`alter table erasure_mask_grants enable row level security`.execute(db);
  await sql`revoke all on erasure_mask_grants from public, cmcrm_app, cmcrm_retention`.execute(db);
  await sql`
    create function erasure_mask_open(p_kind text, p_ref uuid, p_subject uuid) returns void
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    declare org uuid := current_org_id();
    begin
      if p_kind is null or p_kind not in ('pedido', 'trabalho', 'titular') or p_ref is null then
        raise exception 'mascara da trilha recusada: pedido invalido' using errcode = '42501';
      end if;
      if not exists (select 1 from erasure_mask_grants where txid = txid_current() and subject_id = p_subject)
         and not exists (select 1 from people where id = p_subject and organization_id = org and anonymized_at is null)
         and not exists (select 1 from leads where id = p_subject and organization_id = org and anonymized_at is null)
         and not exists (select 1 from users where id = p_subject and organization_id = org and status <> 'removido')
         and not exists (select 1 from erasure_text_jobs where subject_id = p_subject and organization_id = org and status <> 'concluido')
      then
        raise exception 'mascara da trilha recusada: nao ha esquecimento deste cadastro' using errcode = '42501';
      end if;
      insert into erasure_mask_grants (txid, subject_id, kind, ref)
      values (txid_current(), p_subject, p_kind, p_ref)
      on conflict (txid, subject_id) do update set kind = excluded.kind, ref = excluded.ref, aberta = true;
    end $$`.execute(db);
  // Fecha, ou reabre o que ESTA transação já abriu: sem autorização aberta antes, ligar é recusado.
  await sql`
    create function erasure_mask_set(p_aberta boolean) returns void
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    begin
      update erasure_mask_grants set aberta = p_aberta where txid = txid_current() and kind <> 'entrega';
      if p_aberta and not found then
        raise exception 'mascara da trilha recusada: nao ha esquecimento nesta transacao' using errcode = '42501';
      end if;
    end $$`.execute(db);
  for (const f of ["erasure_mask_open(text, uuid, uuid)", "erasure_mask_set(boolean)"]) {
    await sql`revoke all on function ${sql.raw(f)} from public`.execute(db);
    await sql`grant execute on function ${sql.raw(f)} to cmcrm_app, cmcrm_retention`.execute(db);
  }
  await sql`
    create function erasure_mask_confere() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    declare g erasure_mask_grants%rowtype;
    begin
      select * into g from erasure_mask_grants where txid = new.txid and subject_id = new.subject_id;
      if not found or g.kind = 'entrega' then return null; end if;
      if not (exists (select 1 from people where id = g.subject_id and anonymized_at is not null)
              or exists (select 1 from leads where id = g.subject_id and anonymized_at is not null)
              or exists (select 1 from users where id = g.subject_id and status = 'removido'))
         or (g.kind = 'pedido' and not exists (select 1 from data_subject_requests
              where id = g.ref and subject_id = g.subject_id and kind = 'esquecimento'))
         or (g.kind = 'trabalho' and not exists (select 1 from erasure_text_jobs
              where id = g.ref and subject_id = g.subject_id))
      then
        raise exception 'mascara da trilha recusada: esquecimento nao aconteceu' using errcode = '42501';
      end if;
      delete from erasure_mask_grants where txid = g.txid and subject_id = g.subject_id;
      return null;
    end $$`.execute(db);
  await sql`
    create constraint trigger erasure_mask_confere after insert on erasure_mask_grants
      deferrable initially deferred for each row execute function erasure_mask_confere()`.execute(
    db,
  );
  // O esquecimento não se desfaz: senão anonimizar e voltar atrás abriria a máscara de graça.
  await sql`
    create function erasure_irreversivel() returns trigger language plpgsql as $$
    begin
      raise exception 'anonimizacao e remocao nao se desfazem' using errcode = '42501';
    end $$`.execute(db);
  for (const t of ["people", "leads"]) {
    await sql`create trigger erasure_irreversivel before update of anonymized_at on ${sql.table(t)}
      for each row when (old.anonymized_at is not null and new.anonymized_at is null)
      execute function erasure_irreversivel()`.execute(db);
  }
  await sql`create trigger erasure_irreversivel before update of status on users
    for each row when (old.status = 'removido' and new.status <> 'removido')
    execute function erasure_irreversivel()`.execute(db);
  // Trabalho de troca só nasce dentro de um esquecimento aberto (forjado, abriria a máscara mais
  // tarde), e o envelope limpo só leva referência quando nasce dentro de um.
  await sql`
    create function erasure_job_guard() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    begin
      if tg_op = 'INSERT' then
        if not exists (select 1 from erasure_mask_grants
                       where txid = txid_current() and subject_id = new.subject_id and kind <> 'entrega') then
          raise exception 'trabalho de troca recusado: fora de um esquecimento' using errcode = '42501';
        end if;
      elsif new.subject_id <> old.subject_id or new.organization_id <> old.organization_id
            or (old.status = 'concluido' and new.status <> 'concluido') then
        raise exception 'trabalho de troca recusado: alvo e conclusao nao mudam' using errcode = '42501';
      end if;
      return new;
    end $$`.execute(db);
  await sql`create trigger erasure_job_guard before insert or update on erasure_text_jobs
    for each row execute function erasure_job_guard()`.execute(db);
  await sql`
    create function erasure_envelope_guard() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    begin
      -- A referência é sempre a do esquecimento aberto nesta transação, nunca a de quem grava.
      -- Fora de um esquecimento fica nula, e envelope sem referência não abre máscara na entrega.
      new.ref := (select ref from erasure_mask_grants
                  where txid = txid_current() and kind <> 'entrega' limit 1);
      return new;
    end $$`.execute(db);
  await sql`create trigger erasure_envelope_guard before insert or update on erasure_demand_envelopes
    for each row execute function erasure_envelope_guard()`.execute(db);
  await sql`
    create function erasure_apply_demand_envelope() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    declare limpo jsonb; por uuid;
    begin
      delete from erasure_demand_envelopes
        where demand_id = new.id and organization_id = new.organization_id
        returning envelope, ref into limpo, por;
      if limpo is not null then
        new.envelope := limpo;
      end if;
      if por is not null then
        -- Vale só para a linha da trilha desta demanda.
        insert into erasure_mask_grants (txid, subject_id, kind, ref)
        values (txid_current(), new.id, 'entrega', por)
        on conflict (txid, subject_id) do nothing;
      end if;
      return new;
    end $$`.execute(db);
  await sql`
    create trigger presales_demands_erasure_envelope
      before update of delivery_status on presales_demands
      for each row when (new.delivery_status = 'entregue')
      execute function erasure_apply_demand_envelope()`.execute(db);
  // Os gatilhos AFTER disparam em ordem de nome: este fecha depois do de auditoria.
  await sql`
    create function erasure_scrub_off() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    begin
      delete from erasure_mask_grants
        where txid = txid_current() and subject_id = new.id and kind = 'entrega';
      return null;
    end $$`.execute(db);
  await sql`
    create trigger zzz_erasure_scrub_off after update of delivery_status on presales_demands
      for each row execute function erasure_scrub_off()`.execute(db);
  // Trilha: enquanto o esquecimento escreve, a linha nasce com o ato (tabela, id, ação, autor) e
  // sem o conteúdo, que ainda cita o titular. Antes do gatilho do encadeamento, para o hash valer
  // sobre o que fica. Nenhuma linha antiga é tocada.
  await sql`
    create function audit_log_erasure_mask() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    declare g erasure_mask_grants%rowtype;
    begin
      select * into g from erasure_mask_grants
        where txid = txid_current() and aberta
          and (kind <> 'entrega'
               or (new.entity_table = 'presales_demands' and new.entity_id::text = subject_id::text))
        order by (kind = 'entrega') limit 1;
      if found then
        -- A linha diz que foi ocultada e por qual pedido, conferido no commit.
        new.changes := coalesce(audit_mask_owned(new.changes, null), '{}'::jsonb)
          || jsonb_build_object('ocultado', jsonb_build_object(
            'type', 'esquecimento', 'kind', g.kind, 'ref', g.ref));
      end if;
      return new;
    end $$`.execute(db);
  await sql`
    create trigger audit_log_a0_erasure_mask before insert on audit_log
      for each row execute function audit_log_erasure_mask()`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_log_a0_erasure_mask on audit_log`.execute(db);
  await sql`drop function if exists audit_log_erasure_mask()`.execute(db);
  await sql`drop trigger if exists zzz_erasure_scrub_off on presales_demands`.execute(db);
  await sql`drop function if exists erasure_scrub_off()`.execute(db);
  await sql`drop trigger if exists presales_demands_erasure_envelope on presales_demands`.execute(
    db,
  );
  await sql`drop function if exists erasure_apply_demand_envelope()`.execute(db);
  for (const t of ["people", "leads", "users"]) {
    await sql`drop trigger if exists erasure_irreversivel on ${sql.table(t)}`.execute(db);
  }
  await sql`drop table if exists erasure_demand_envelopes`.execute(db);
  await sql`drop table if exists erasure_text_jobs`.execute(db);
  await sql`drop table if exists erasure_mask_grants`.execute(db);
  for (const f of [
    "erasure_irreversivel()",
    "erasure_job_guard()",
    "erasure_envelope_guard()",
    "erasure_mask_confere()",
    "erasure_mask_open(text, uuid, uuid)",
    "erasure_mask_set(boolean)",
  ]) {
    await sql`drop function if exists ${sql.raw(f)}`.execute(db);
  }
  await sql`alter table presales_demands drop column if exists discarded_at`.execute(db);
}
