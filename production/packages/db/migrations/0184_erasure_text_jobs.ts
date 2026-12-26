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
      envelope jsonb not null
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
  // Não há máscara na inserção da trilha: a conta do programa não tem como ocultar o que grava.
  // A trilha de `presales_demands` não guarda `envelope` (0154).
  await registroDaOcultacao(db);
  await sql`
    create function erasure_apply_demand_envelope() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    declare limpo jsonb;
    begin
      delete from erasure_demand_envelopes
        where demand_id = new.id and organization_id = new.organization_id
        returning envelope into limpo;
      if limpo is not null then
        new.envelope := limpo;
      end if;
      return new;
    end $$`.execute(db);
  await sql`
    create trigger presales_demands_erasure_envelope
      before update of delivery_status on presales_demands
      for each row when (new.delivery_status = 'entregue')
      execute function erasure_apply_demand_envelope()`.execute(db);
}

const MASCARA = "uuid[], text[], text[], text[], text[], text[]";
const APLICAR = "uuid[], text[], text[], uuid, text[], text[], text[]";

/**
 * A ocultação acontece no pedido, como na 0165. Havendo troca de texto aberta para o titular, o
 * alvo e os termos ficam guardados aqui, onde só `cmcrm_retention` lê e escreve: a passada do fim
 * da troca usa SÓ este registro. `erasure_text_jobs` e `audit_log` são graváveis pela conta do
 * programa e não decidem o que ocultar no fim. Sem registro, nada é ocultado.
 */
async function registroDaOcultacao(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table erasure_mask_records (
      organization_id uuid not null references organizations(id) on delete cascade,
      subject_id uuid not null,
      pseudonym uuid not null,
      entity_ids uuid[] not null,
      local_user_ids text[] not null,
      external_ids text[] not null,
      subject_ids text[] not null,
      owned_tables text[] not null,
      keep_actions text[] not null,
      contains text[] not null,
      exact text[] not null,
      phones text[] not null,
      created_at timestamptz not null default now(),
      primary key (organization_id, subject_id)
    )`.execute(db);
  await sql`alter table erasure_mask_records enable row level security`.execute(db);
  await sql`alter table erasure_mask_records force row level security`.execute(db);
  await sql`create policy erasure_mask_records_org on erasure_mask_records for all
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`revoke all on erasure_mask_records from public, cmcrm_app`.execute(db);
  await sql`grant select, insert, update, delete on erasure_mask_records to cmcrm_retention`.execute(
    db,
  );

  // As linhas do próprio titular (mesmo critério da 0165).
  await sql`
    create function audit_mask_owned_rows(
      p_entity_ids uuid[], p_local_user_ids text[], p_external_ids text[],
      p_subject_ids text[], p_owned_tables text[], p_keep_actions text[]
    ) returns uuid[]
    language sql stable
    set search_path = pg_catalog, public, pg_temp
    as $$
      select coalesce(array_agg(a.id), '{}')
        from audit_log a
       where a.organization_id = current_org_id()
         and a.action <> all(coalesce(p_keep_actions, '{}'))
         and (a.entity_id = any(coalesce(p_entity_ids, '{}'))
              or a.changes->>'local_user_id' = any(coalesce(p_local_user_ids, '{}'))
              or a.changes->>'external_id' = any(coalesce(p_external_ids, '{}'))
              or a.changes->'old'->>'local_user_id' = any(coalesce(p_local_user_ids, '{}'))
              or a.changes->'new'->>'local_user_id' = any(coalesce(p_local_user_ids, '{}'))
              or a.changes->'old'->>'external_id' = any(coalesce(p_external_ids, '{}'))
              or a.changes->'new'->>'external_id' = any(coalesce(p_external_ids, '{}'))
              or (a.entity_table = 'custom_field_values'
                  and (a.changes->'old'->>'entity_id' = any(coalesce(p_subject_ids, '{}'))
                       or a.changes->'new'->>'entity_id' = any(coalesce(p_subject_ids, '{}'))))
              or (a.entity_table = any(coalesce(p_owned_tables, '{}'))
                  and (a.changes->'old'->>'person_id' = any(coalesce(p_subject_ids, '{}'))
                       or a.changes->'new'->>'person_id' = any(coalesce(p_subject_ids, '{}'))
                       or a.changes->'old'->>'user_id' = any(coalesce(p_subject_ids, '{}'))
                       or a.changes->'new'->>'user_id' = any(coalesce(p_subject_ids, '{}')))))
    $$
  `.execute(db);

  // O UPDATE da 0165, com alvo e termos já prontos. Só as duas funções definer abaixo chamam.
  await sql`
    create function audit_mask_apply(
      p_owned uuid[], p_local_user_ids text[], p_keep_actions text[], p_pseudonym uuid,
      p_contains text[], p_exact text[], p_phones text[]
    ) returns text[]
    language plpgsql
    set search_path = pg_catalog, public, pg_temp
    as $$
    declare
      v_org uuid := current_org_id();
      v_purge uuid := gen_random_uuid();
      v_tables text[];
    begin
      perform set_config('cmcrm.audit_mask', 'on', true);
      with alvo as (
        select a.id,
               audit_mask_terms(
                 case when a.id = any(p_owned) then audit_mask_owned(a.changes, null) else a.changes end,
                 coalesce(p_local_user_ids, '{}'), p_pseudonym::text, p_contains, p_exact, p_phones
               ) as changes,
               case when a.actor_user_id::text = any(coalesce(p_local_user_ids, '{}'))
                    then p_pseudonym else a.actor_user_id end as actor_user_id
          from audit_log a
         where a.organization_id = v_org
           and a.action <> all(coalesce(p_keep_actions, '{}'))
      ), feito as (
        update audit_log a
           set changes = alvo.changes, actor_user_id = alvo.actor_user_id
          from alvo
         where a.id = alvo.id
           and (a.changes is distinct from alvo.changes
                or a.actor_user_id is distinct from alvo.actor_user_id)
        returning a.entity_table
      )
      select coalesce(array_agg(entity_table), '{}') into v_tables from feito;
      perform set_config('cmcrm.audit_mask', 'off', true);

      if cardinality(v_tables) > 0 then
        insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
        values (v_org, null, 'privacy.subject_purge', 'privacy_subject_purge', v_purge,
          jsonb_build_object('old', null, 'new', jsonb_build_object(
            'purgeId', v_purge,
            'deletedTotal', 0,
            'anonymizedTotal', cardinality(v_tables),
            'anonymized', (select jsonb_object_agg(t, n) from
                             (select t, count(*) n from unnest(v_tables) t group by t) c))));
      end if;
      return v_tables;
    end
    $$
  `.execute(db);

  // A função da 0165 fica guardada (o down a devolve); a nova, com o mesmo nome, também registra.
  await sql`alter function audit_log_subject_mask(${sql.raw(MASCARA)}) rename to audit_log_subject_mask_0165`.execute(
    db,
  );
  await sql`revoke execute on function audit_log_subject_mask_0165(${sql.raw(MASCARA)}) from cmcrm_retention`.execute(
    db,
  );
  await sql`
    create function audit_log_subject_mask(
      p_entity_ids uuid[], p_local_user_ids text[], p_external_ids text[],
      p_subject_ids text[], p_owned_tables text[], p_keep_actions text[]
    ) returns setof text
    language plpgsql
    security definer
    set search_path = pg_catalog, public, pg_temp
    as $$
    declare
      v_org uuid := current_org_id();
      v_pseudonym uuid;
      v_owned uuid[];
      v_contains text[];
      v_exact text[];
      v_phones text[];
    begin
      if coalesce(cardinality(p_entity_ids), 0) + coalesce(cardinality(p_local_user_ids), 0)
         + coalesce(cardinality(p_external_ids), 0) = 0 then
        raise exception 'audit_log_subject_mask: sem titular' using errcode = '22023';
      end if;

      v_owned := audit_mask_owned_rows(p_entity_ids, p_local_user_ids, p_external_ids,
                                       p_subject_ids, p_owned_tables, p_keep_actions);

      -- identificadores do titular, lidos das linhas dele antes de ocultar
      with lados as (
        select a.entity_table, l.lado
          from audit_log a,
               lateral (values (a.changes), (a.changes->'old'), (a.changes->'new')) l(lado)
         where a.id = any(v_owned) and a.entity_id = any(coalesce(p_entity_ids, '{}'))
           and jsonb_typeof(l.lado) = 'object'
      ), campos as (
        select e.key, x.valor
          from lados,
               lateral jsonb_each(lados.lado) e,
               lateral jsonb_array_elements_text(
                 case jsonb_typeof(e.value)
                   when 'array' then e.value
                   when 'string' then jsonb_build_array(e.value)
                   else '[]'::jsonb end) x(valor)
         where (lados.entity_table in ('people', 'leads', 'users')
                and e.key in ('name', 'contact_name', 'channel_handle', 'email', 'emails', 'phone',
                              'phones', 'assistant_name', 'assistant_email', 'assistant_phone',
                              'linkedin_url', 'photo_url'))
            or (lados.entity_table = 'communications'
                and e.key in ('contact_email', 'contact_phone'))
      ), limpos as (
        select key, lower(btrim(valor)) as valor from campos
         where lower(btrim(valor)) not in ('', '[oculto]', 'contato anonimizado', 'usuário removido')
           and valor not like '%@cmcrm.invalid'
      )
      select
        array(
          select valor from limpos where length(valor) >= 5
             and (key not in ('name', 'contact_name', 'assistant_name') or valor like '% %')
          union
          select lower(x) from unnest(coalesce(p_external_ids, '{}')) x where length(x) >= 5
          union
          select m[1] from audit_log a,
                 lateral regexp_matches(a.changes::text,
                   '([0-9]{3}\\.[0-9]{3}\\.[0-9]{3}-[0-9]{2})', 'g') m
           where a.id = any(v_owned)
        ),
        array(select valor from limpos
               where key in ('name', 'contact_name', 'assistant_name') and valor not like '% %'),
        array(
          select distinct right(d, 9) from (
            select regexp_replace(valor, '[^0-9]', '', 'g') as d from limpos
             where key in ('phone', 'phones', 'contact_phone', 'assistant_phone', 'channel_handle')
               and valor !~ '@') t
           where length(d) >= 8
          union
          -- CPF das linhas dele, só dígitos: acha também a escrita sem pontuação
          select regexp_replace(m[1], '[^0-9]', '', 'g') from audit_log a,
                 lateral regexp_matches(a.changes::text,
                   '\\m([0-9]{3}\\.?[0-9]{3}\\.?[0-9]{3}-?[0-9]{2})\\M', 'g') m
           where a.id = any(v_owned))
        into v_contains, v_exact, v_phones;

      select r.pseudonym into v_pseudonym from erasure_mask_records r
       where r.organization_id = v_org and r.subject_id::text = any(p_subject_ids) limit 1;
      v_pseudonym := coalesce(v_pseudonym, gen_random_uuid());

      -- Só há o que guardar quando ainda vai haver a passada do fim da troca. Repetir o pedido
      -- soma: a segunda leitura já encontra as linhas ocultadas e não pode esvaziar o registro.
      insert into erasure_mask_records as r
        (organization_id, subject_id, pseudonym, entity_ids, local_user_ids, external_ids,
         subject_ids, owned_tables, keep_actions, contains, exact, phones)
      select distinct v_org, j.subject_id, v_pseudonym, coalesce(p_entity_ids, '{}'),
             coalesce(p_local_user_ids, '{}'), coalesce(p_external_ids, '{}'),
             coalesce(p_subject_ids, '{}'), coalesce(p_owned_tables, '{}'),
             coalesce(p_keep_actions, '{}'), v_contains, v_exact, v_phones
        from erasure_text_jobs j
       where j.organization_id = v_org and j.status <> 'concluido'
         and j.subject_id::text = any(p_subject_ids)
      on conflict (organization_id, subject_id) do update set
        entity_ids = array(select distinct x from unnest(r.entity_ids || excluded.entity_ids) x),
        local_user_ids = array(select distinct x from unnest(r.local_user_ids || excluded.local_user_ids) x),
        external_ids = array(select distinct x from unnest(r.external_ids || excluded.external_ids) x),
        subject_ids = array(select distinct x from unnest(r.subject_ids || excluded.subject_ids) x),
        owned_tables = array(select distinct x from unnest(r.owned_tables || excluded.owned_tables) x),
        keep_actions = array(select distinct x from unnest(r.keep_actions || excluded.keep_actions) x),
        contains = array(select distinct x from unnest(r.contains || excluded.contains) x),
        exact = array(select distinct x from unnest(r.exact || excluded.exact) x),
        phones = array(select distinct x from unnest(r.phones || excluded.phones) x);

      return query select unnest(audit_mask_apply(v_owned, p_local_user_ids, p_keep_actions,
                                                  v_pseudonym, v_contains, v_exact, v_phones));
    end
    $$
  `.execute(db);

  // A passada do fim da troca. Do trabalho só se lê qual titular; alvo e termos vêm do registro.
  await sql`
    create function audit_log_subject_remask(p_job_id uuid) returns setof text
    language plpgsql
    security definer
    set search_path = pg_catalog, public, pg_temp
    as $$
    declare r erasure_mask_records%rowtype;
    begin
      select m.* into r from erasure_mask_records m
        join erasure_text_jobs j
          on j.organization_id = m.organization_id and j.subject_id = m.subject_id
       where j.id = p_job_id and m.organization_id = current_org_id();
      if not found then
        raise exception 'audit_log_subject_remask: sem registro do pedido; nada foi ocultado'
          using errcode = 'P0002';
      end if;
      return query select unnest(audit_mask_apply(
        audit_mask_owned_rows(r.entity_ids, r.local_user_ids, r.external_ids,
                              r.subject_ids, r.owned_tables, r.keep_actions),
        r.local_user_ids, r.keep_actions, r.pseudonym, r.contains, r.exact, r.phones));
    end
    $$
  `.execute(db);

  for (const fn of [
    sql`audit_mask_owned_rows(${sql.raw(MASCARA)})`,
    sql`audit_mask_apply(${sql.raw(APLICAR)})`,
    sql`audit_log_subject_mask(${sql.raw(MASCARA)})`,
    sql`audit_log_subject_remask(uuid)`,
  ]) {
    await sql`revoke all on function ${fn} from public, cmcrm_app`.execute(db);
  }
  await sql`grant execute on function audit_log_subject_mask(${sql.raw(MASCARA)}) to cmcrm_retention`.execute(
    db,
  );
  await sql`grant execute on function audit_log_subject_remask(uuid) to cmcrm_retention`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists audit_log_subject_remask(uuid)`.execute(db);
  await sql`drop function if exists audit_log_subject_mask(${sql.raw(MASCARA)})`.execute(db);
  await sql`alter function audit_log_subject_mask_0165(${sql.raw(MASCARA)}) rename to audit_log_subject_mask`.execute(
    db,
  );
  await sql`grant execute on function audit_log_subject_mask(${sql.raw(MASCARA)}) to cmcrm_retention`.execute(
    db,
  );
  await sql`drop function if exists audit_mask_apply(${sql.raw(APLICAR)})`.execute(db);
  await sql`drop function if exists audit_mask_owned_rows(${sql.raw(MASCARA)})`.execute(db);
  await sql`drop table if exists erasure_mask_records`.execute(db);
  await sql`drop trigger if exists presales_demands_erasure_envelope on presales_demands`.execute(
    db,
  );
  await sql`drop function if exists erasure_apply_demand_envelope()`.execute(db);
  await sql`drop table if exists erasure_demand_envelopes`.execute(db);
  await sql`drop table if exists erasure_text_jobs`.execute(db);
  await sql`drop function if exists erasure_apply_demand_envelope()`.execute(db);
  await sql`alter table presales_demands drop column if exists discarded_at`.execute(db);
}
