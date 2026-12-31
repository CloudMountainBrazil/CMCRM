import { Kysely, sql } from "kysely";

/**
 * Ocultação repetível: a troca de texto que continua depois do esquecimento grava na trilha o valor
 * anterior de registros que não abriam na primeira vez. `audit_log_subject_mask` lê o que procurar
 * das linhas do próprio titular, que já estão mascaradas; passa a guardar o que leu em
 * `erasure_mask_terms` (sem acesso para o programa nem para a retenção) até a troca fechar.
 * O corpo da função é o da 0165 com esse passo a mais; a volta devolve o da 0165.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`
    create table erasure_mask_terms (
      organization_id uuid not null references organizations(id) on delete cascade,
      subject_id uuid not null,
      contains text[] not null,
      exact text[] not null,
      phones text[] not null,
      primary key (organization_id, subject_id)
    )`.execute(db);
  await sql`alter table erasure_mask_terms enable row level security`.execute(db);
  await sql`alter table erasure_mask_terms force row level security`.execute(db);
  await sql`create policy erasure_mask_terms_org on erasure_mask_terms for all
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`revoke all on erasure_mask_terms from public, cmcrm_app, cmcrm_retention`.execute(db);
  // Troca fechada (spec apagado): os termos saem junto.
  await sql`
    create function erasure_forget_mask_terms() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    begin
      delete from erasure_mask_terms m
       where m.organization_id = new.organization_id and m.subject_id = new.subject_id
         and not exists (select 1 from erasure_text_jobs j
           where j.organization_id = new.organization_id and j.subject_id = new.subject_id
             and j.spec is not null);
      return null;
    end $$`.execute(db);
  await sql`revoke all on function erasure_forget_mask_terms() from public`.execute(db);
  await sql`
    create trigger erasure_text_jobs_forget_terms
      after update of spec on erasure_text_jobs
      for each row when (new.spec is null)
      execute function erasure_forget_mask_terms()`.execute(db);
  await sql`
    create or replace function audit_log_subject_mask(
      p_entity_ids uuid[], p_local_user_ids text[], p_external_ids text[],
      p_subject_ids text[], p_owned_tables text[], p_keep_actions text[]
    ) returns setof text
    language plpgsql
    security definer
    set search_path = pg_catalog, public
    as $$
    declare
      v_org uuid := current_org_id();
      v_pseudonym uuid := gen_random_uuid();
      v_purge uuid := gen_random_uuid();
      v_owned uuid[];
      v_contains text[];
      v_exact text[];
      v_phones text[];
      v_tables text[];
      v_subject uuid;
    begin
      if coalesce(cardinality(p_entity_ids), 0) + coalesce(cardinality(p_local_user_ids), 0)
         + coalesce(cardinality(p_external_ids), 0) = 0 then
        raise exception 'audit_log_subject_mask: sem titular' using errcode = '22023';
      end if;

      -- as linhas do próprio titular
      select coalesce(array_agg(a.id), '{}') into v_owned
        from audit_log a
       where a.organization_id = v_org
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
                       or a.changes->'new'->>'user_id' = any(coalesce(p_subject_ids, '{}')))));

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

      -- 0297: o que se leu da trilha vale para repetir a ocultação (troca de texto que continua
      -- depois: as linhas do titular já estão mascaradas e não dizem mais o que procurar).
      -- Só enquanto houver troca aberta do titular; só esta função escreve e lê.
      for v_subject in
        select j.subject_id from erasure_text_jobs j
         where j.organization_id = v_org and j.spec is not null
           and (j.subject_id = any(coalesce(p_entity_ids, '{}'))
                or j.subject_id::text = any(coalesce(p_local_user_ids, '{}')))
      loop
        insert into erasure_mask_terms as m (organization_id, subject_id, contains, exact, phones)
        values (v_org, v_subject, v_contains, v_exact, v_phones)
        on conflict (organization_id, subject_id) do update set
          contains = array(select unnest(m.contains) union select unnest(excluded.contains)),
          exact = array(select unnest(m.exact) union select unnest(excluded.exact)),
          phones = array(select unnest(m.phones) union select unnest(excluded.phones))
        returning m.contains, m.exact, m.phones into v_contains, v_exact, v_phones;
      end loop;

      perform set_config('cmcrm.audit_mask', 'on', true);
      with alvo as (
        select a.id,
               audit_mask_terms(
                 case when a.id = any(v_owned) then audit_mask_owned(a.changes, null) else a.changes end,
                 coalesce(p_local_user_ids, '{}'), v_pseudonym::text, v_contains, v_exact, v_phones
               ) as changes,
               case when a.actor_user_id::text = any(coalesce(p_local_user_ids, '{}'))
                    then v_pseudonym else a.actor_user_id end as actor_user_id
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

      -- a própria ocultação deixa uma linha, na mesma transação, sem nada que identifique o titular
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
      return query select unnest(v_tables);
    end
    $$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function audit_log_subject_mask(
      p_entity_ids uuid[], p_local_user_ids text[], p_external_ids text[],
      p_subject_ids text[], p_owned_tables text[], p_keep_actions text[]
    ) returns setof text
    language plpgsql
    security definer
    set search_path = pg_catalog, public
    as $$
    declare
      v_org uuid := current_org_id();
      v_pseudonym uuid := gen_random_uuid();
      v_purge uuid := gen_random_uuid();
      v_owned uuid[];
      v_contains text[];
      v_exact text[];
      v_phones text[];
      v_tables text[];
    begin
      if coalesce(cardinality(p_entity_ids), 0) + coalesce(cardinality(p_local_user_ids), 0)
         + coalesce(cardinality(p_external_ids), 0) = 0 then
        raise exception 'audit_log_subject_mask: sem titular' using errcode = '22023';
      end if;

      -- as linhas do próprio titular
      select coalesce(array_agg(a.id), '{}') into v_owned
        from audit_log a
       where a.organization_id = v_org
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
                       or a.changes->'new'->>'user_id' = any(coalesce(p_subject_ids, '{}')))));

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

      perform set_config('cmcrm.audit_mask', 'on', true);
      with alvo as (
        select a.id,
               audit_mask_terms(
                 case when a.id = any(v_owned) then audit_mask_owned(a.changes, null) else a.changes end,
                 coalesce(p_local_user_ids, '{}'), v_pseudonym::text, v_contains, v_exact, v_phones
               ) as changes,
               case when a.actor_user_id::text = any(coalesce(p_local_user_ids, '{}'))
                    then v_pseudonym else a.actor_user_id end as actor_user_id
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

      -- a própria ocultação deixa uma linha, na mesma transação, sem nada que identifique o titular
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
      return query select unnest(v_tables);
    end
    $$
  `.execute(db);
  await sql`drop trigger if exists erasure_text_jobs_forget_terms on erasure_text_jobs`.execute(db);
  await sql`drop function if exists erasure_forget_mask_terms()`.execute(db);
  await sql`drop table if exists erasure_mask_terms`.execute(db);
}
