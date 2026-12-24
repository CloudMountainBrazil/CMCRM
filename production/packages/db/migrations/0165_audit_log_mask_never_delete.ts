import { Kysely, sql } from "kysely";

/**
 * NINGUÉM APAGA TRILHA (decisões do dono de 29/09/2026 e 14/12/2026).
 *
 * A eliminação do titular (LGPD) deixa de apagar linha de `audit_log` e passa a OCULTAR o dado
 * pessoal. A linha fica com quem (`actor_user_id`), quando, qual ação e qual objeto.
 *
 * - `audit_log_guard_delete` passa a recusar TODO `DELETE`, de qualquer role.
 * - `audit_log_retention_purge` e `audit_log_subject_purge` passam a só recusar (42501); a retenção
 *   por idade da trilha saiu do catálogo, e políticas já salvas são desligadas aqui.
 * - `audit_log_subject_mask` é a única porta de alteração: mexe só em `changes` e, quando o autor é
 *   o próprio titular, troca `actor_user_id` por um pseudônimo sem tabela de correspondência.
 * - A FK `actor_user_id -> users` sai: apagar um usuário (ou uma organização em cascata) não pode
 *   zerar o "quem" da trilha.
 *
 * O que é ocultado: (1) nas linhas do próprio titular, todo texto e número, menos ids, datas de
 * sistema (`*_at`) e códigos (`status`, `role`...); (2) em qualquer linha da organização, o valor de
 * texto que cite e-mail, telefone, nome completo, identificador externo ou CPF do titular, lidos das
 * próprias linhas dele (não passam pelo Temporal); (3) o id da conta eliminada vira o pseudônimo (ids de pessoa/lead ficam: são o "qual objeto").
 * Linhas mascaradas ganham `chain_amended` (0158): o encadeamento continua conferido.
 *
 * Reaplicar não muda nada: a máscara é ponto fixo e só atualiza linha que de fato mudaria.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  // Linhas do titular: o que sobra é estrutura (ids, datas de sistema, códigos).
  await sql`
    create or replace function audit_mask_owned(v jsonb, k text) returns jsonb
    language plpgsql immutable
    set search_path = pg_catalog, public
    as $$
    declare s text;
    begin
      case jsonb_typeof(v)
        when 'object' then
          return (select coalesce(jsonb_object_agg(e.key, audit_mask_owned(e.value, e.key)), '{}'::jsonb)
                    from jsonb_each(v) e);
        when 'array' then
          return (select coalesce(jsonb_agg(audit_mask_owned(e.value, k) order by e.ord), '[]'::jsonb)
                    from jsonb_array_elements(v) with ordinality e(value, ord));
        when 'string' then
          s := v #>> '{}';
          if (k is distinct from 'external_id'
                and s ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
             or (k like '%\\_at' and s ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:')
             or k in ('status', 'role', 'kind', 'type', 'action', 'outcome', 'entity_type',
                      'subject_type', 'error_code', 'idempotency_key') then
            return v;
          end if;
          return to_jsonb('[oculto]'::text);
        when 'number' then
          return to_jsonb('[oculto]'::text);
        else
          return v;
      end case;
    end
    $$
  `.execute(db);

  // Qualquer linha: ids do titular viram pseudônimo; valor que cita identificador dele é ocultado.
  await sql`
    create or replace function audit_mask_terms(
      v jsonb, p_ids text[], p_pseudonym text, p_contains text[], p_exact text[], p_phones text[]
    ) returns jsonb
    language plpgsql immutable
    set search_path = pg_catalog, public
    as $$
    declare s text;
    begin
      case jsonb_typeof(v)
        when 'object' then
          return (select coalesce(jsonb_object_agg(e.key,
                    audit_mask_terms(e.value, p_ids, p_pseudonym, p_contains, p_exact, p_phones)), '{}'::jsonb)
                    from jsonb_each(v) e);
        when 'array' then
          return (select coalesce(jsonb_agg(
                    audit_mask_terms(e.value, p_ids, p_pseudonym, p_contains, p_exact, p_phones) order by e.ord), '[]'::jsonb)
                    from jsonb_array_elements(v) with ordinality e(value, ord));
        when 'string' then
          s := v #>> '{}';
          if s = any(p_ids) then return to_jsonb(p_pseudonym); end if;
          if s ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             or s ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:' then
            return v;
          end if;
          if lower(btrim(s)) = any(p_exact)
             or exists (select 1 from unnest(p_contains) t where strpos(lower(s), t) > 0)
             or exists (select 1 from unnest(p_phones) t
                         where strpos(regexp_replace(s, '[^0-9]', '', 'g'), t) > 0) then
            return to_jsonb('[oculto]'::text);
          end if;
          return v;
        when 'number' then
          if exists (select 1 from unnest(p_phones) t where strpos(v #>> '{}', t) > 0) then
            return to_jsonb('[oculto]'::text);
          end if;
          return v;
        else
          return v;
      end case;
    end
    $$
  `.execute(db);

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

  await sql`revoke all on function audit_log_subject_mask(uuid[], text[], text[], text[], text[], text[]) from public`.execute(
    db,
  );
  await sql`grant execute on function audit_log_subject_mask(uuid[], text[], text[], text[], text[], text[]) to cmcrm_retention`.execute(
    db,
  );
  // FORCE RLS: o dono também precisa de policy para o UPDATE de dentro da função.
  await sql`
    do $$
    declare v_owner text;
    begin
      select pg_get_userbyid(proowner) into v_owner from pg_proc
        where oid = 'audit_log_subject_mask(uuid[], text[], text[], text[], text[], text[])'::regprocedure;
      execute format(
        'create policy audit_log_owner_mask_update on audit_log for update to %I using (organization_id = current_org_id()) with check (organization_id = current_org_id())',
        v_owner);
    end
    $$
  `.execute(db);

  await sql`
    create or replace function audit_log_guard_update() returns trigger
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      if coalesce(current_setting('cmcrm.audit_mask', true), 'off') = 'on'
         and current_user in (
           select pg_get_userbyid(proowner) from pg_proc
           where oid = to_regprocedure('audit_log_subject_mask(uuid[], text[], text[], text[], text[], text[])')
         )
         and (to_jsonb(new) - 'changes' - 'actor_user_id' - 'chain_amended')
             = (to_jsonb(old) - 'changes' - 'actor_user_id' - 'chain_amended')
         and (old.actor_user_id is null) = (new.actor_user_id is null) then
        new.chain_amended := old.chain_amended or old.chain_seq is not null;
        return new;
      end if;
      raise exception 'audit_log e imutavel: UPDATE so por audit_log_subject_mask (role atual: %)', current_user
        using errcode = '42501';
    end
    $$
  `.execute(db);

  await sql`
    create or replace function audit_log_guard_delete() returns trigger
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      raise exception 'audit_log e imutavel: DELETE nao e permitido (role atual: %)', current_user
        using errcode = '42501';
    end
    $$
  `.execute(db);

  // As duas funções que apagavam a trilha ficam com a mesma assinatura e só recusam: quem ainda
  // chamar recebe o motivo, em vez de "função não existe". Sem `security definer`.
  await sql`
    create or replace function audit_log_retention_purge(p_cutoff timestamptz) returns bigint
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      raise exception 'audit_log e imutavel: nao ha expurgo por prazo' using errcode = '42501';
    end
    $$
  `.execute(db);
  await sql`
    create or replace function audit_log_subject_purge(
      p_entity_ids uuid[], p_local_user_ids text[], p_external_ids text[],
      p_subject_ids text[], p_owned_tables text[], p_keep_actions text[]
    ) returns setof text
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      raise exception 'audit_log e imutavel: titular e mascarado por audit_log_subject_mask'
        using errcode = '42501';
    end
    $$
  `.execute(db);
  await sql`drop policy if exists audit_log_owner_retention_delete on audit_log`.execute(db);
  await sql`drop policy if exists audit_log_retention_delete on audit_log`.execute(db);
  await sql`drop policy if exists audit_log_retention_update on audit_log`.execute(db);
  await sql`revoke delete, update (changes) on audit_log from cmcrm_retention`.execute(db);
  // Exceção só desta instrução (decisão do dono de 23/12/2026): a FK era `on delete set null` e
  // zerava o "quem" da trilha. O comentário vai dentro do SQL porque o squawk lê o SQL gerado.
  await sql`
    -- squawk-ignore ban-drop-constraint
    alter table audit_log drop constraint if exists audit_log_actor_user_id_fkey
  `.execute(db);

  // políticas de retenção da trilha já salvas: desligadas (o tipo saiu do catálogo)
  await sql`
    do $$
    declare o record;
    begin
      for o in select id from organizations order by id loop
        perform set_config('app.current_org_id', o.id::text, true);
        update data_retention_policies set enabled = false
          where organization_id = o.id and data_type = 'audit_log' and enabled;
      end loop;
      perform set_config('app.current_org_id', '', true);
    end
    $$
  `.execute(db);
}

/**
 * Volta o esquema à 0158/0155/0149. NÃO desfaz máscaras. A FK volta `not valid` porque autores
 * pseudonimizados não existem em `users`. Políticas desligadas continuam desligadas.
 */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table audit_log add constraint audit_log_actor_user_id_fkey
      foreign key (actor_user_id) references users (id) on delete set null not valid
  `.execute(db);
  await sql`
    create or replace function audit_log_guard_update() returns trigger
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      if pg_trigger_depth() > 1
         and old.actor_user_id is not null and new.actor_user_id is null
         and (to_jsonb(new) - 'actor_user_id' - 'chain_amended')
             = (to_jsonb(old) - 'actor_user_id' - 'chain_amended') then
        new.chain_amended := old.chain_amended or old.chain_seq is not null;
        return new;
      end if;
      if current_user <> 'cmcrm_retention' then
        raise exception 'audit_log e imutavel: UPDATE so pela role cmcrm_retention (role atual: %)', current_user
          using errcode = '42501';
      end if;
      if (to_jsonb(new) - 'changes' - 'chain_amended') is distinct from (to_jsonb(old) - 'changes' - 'chain_amended') then
        raise exception 'audit_log: a retencao so pode alterar a coluna changes'
          using errcode = '42501';
      end if;
      new.chain_amended := old.chain_amended or old.chain_seq is not null;
      return new;
    end
    $$
  `.execute(db);
  await sql`drop policy if exists audit_log_owner_mask_update on audit_log`.execute(db);
  await sql`drop function if exists audit_log_subject_mask(uuid[], text[], text[], text[], text[], text[])`.execute(
    db,
  );
  await sql`drop function if exists audit_mask_terms(jsonb, text[], text, text[], text[], text[])`.execute(
    db,
  );
  await sql`drop function if exists audit_mask_owned(jsonb, text)`.execute(db);

  // as duas funções de remoção voltam como a 0149/0155 as criaram
  await sql`
    create or replace function audit_log_subject_purge(
      p_entity_ids uuid[], p_local_user_ids text[], p_external_ids text[],
      p_subject_ids text[], p_owned_tables text[], p_keep_actions text[]
    ) returns setof text
    language plpgsql
    security definer
    set search_path = pg_catalog, public
    as $$
    begin
      if coalesce(cardinality(p_entity_ids), 0) + coalesce(cardinality(p_local_user_ids), 0)
         + coalesce(cardinality(p_external_ids), 0) = 0 then
        raise exception 'audit_log_subject_purge: sem titular' using errcode = '22023';
      end if;
      perform set_config('cmcrm.audit_retention', 'on', true);
      return query
        delete from audit_log a
        where a.organization_id = current_org_id()
          and (a.entity_id = any(coalesce(p_entity_ids, '{}'))
               or a.changes->>'local_user_id' = any(coalesce(p_local_user_ids, '{}'))
               or a.changes->>'external_id' = any(coalesce(p_external_ids, '{}'))
               or a.changes->'old'->>'local_user_id' = any(coalesce(p_local_user_ids, '{}'))
               or a.changes->'new'->>'local_user_id' = any(coalesce(p_local_user_ids, '{}'))
               or a.changes->'old'->>'external_id' = any(coalesce(p_external_ids, '{}'))
               or a.changes->'new'->>'external_id' = any(coalesce(p_external_ids, '{}'))
               or (a.entity_table = any(coalesce(p_owned_tables, '{}'))
                   and (a.changes->'old'->>'person_id' = any(coalesce(p_subject_ids, '{}'))
                        or a.changes->'new'->>'person_id' = any(coalesce(p_subject_ids, '{}'))
                        or a.changes->'old'->>'user_id' = any(coalesce(p_subject_ids, '{}'))
                        or a.changes->'new'->>'user_id' = any(coalesce(p_subject_ids, '{}')))))
          and a.action <> all(coalesce(p_keep_actions, '{}'))
        returning a.entity_table;
      perform set_config('cmcrm.audit_retention', 'off', true);
    end
    $$
  `.execute(db);
  await sql`
    create or replace function audit_log_retention_purge(p_cutoff timestamptz) returns bigint
    language plpgsql
    security definer
    set search_path = pg_catalog, public
    as $$
    declare n bigint;
    begin
      if p_cutoff is null or p_cutoff > now() then
        raise exception 'audit_log_retention_purge: cutoff nulo ou no futuro' using errcode = '22023';
      end if;
      perform set_config('cmcrm.audit_retention', 'on', true);
      delete from audit_log where organization_id = current_org_id() and created_at < p_cutoff;
      get diagnostics n = row_count;
      perform set_config('cmcrm.audit_retention', 'off', true);
      return n;
    end
    $$
  `.execute(db);
  for (const fn of [
    sql`audit_log_retention_purge(timestamptz)`,
    sql`audit_log_subject_purge(uuid[], text[], text[], text[], text[], text[])`,
  ]) {
    await sql`revoke all on function ${fn} from public`.execute(db);
    await sql`grant execute on function ${fn} to cmcrm_retention`.execute(db);
  }
  await sql`
    create or replace function audit_log_guard_delete() returns trigger
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      if coalesce(current_setting('cmcrm.audit_retention', true), 'off') = 'on'
         and current_user in (
           select pg_get_userbyid(proowner) from pg_proc
           where oid in (
             to_regprocedure('audit_log_retention_purge(timestamptz)'),
             to_regprocedure('audit_log_subject_purge(uuid[], text[], text[], text[], text[], text[])')
           )
         ) then
        if old.chain_seq is not null then
          insert into audit_chain_tombstone (organization_id, chain_seq, prev_hash, row_hash, reason)
            values (old.organization_id, old.chain_seq, old.prev_hash, old.row_hash, 'retencao_ou_titular');
        end if;
        return old;
      end if;
      raise exception 'audit_log e imutavel: DELETE so por audit_log_retention_purge ou audit_log_subject_purge (role atual: %)', current_user
        using errcode = '42501';
    end
    $$
  `.execute(db);
  await sql`grant update (changes) on audit_log to cmcrm_retention`.execute(db);
  await sql`
    create policy audit_log_retention_update on audit_log for update to cmcrm_retention
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy audit_log_retention_delete on audit_log for delete to cmcrm_retention
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    do $$
    declare v_owner text;
    begin
      select pg_get_userbyid(proowner) into v_owner from pg_proc
        where oid = 'audit_log_retention_purge(timestamptz)'::regprocedure;
      execute format(
        'create policy audit_log_owner_retention_delete on audit_log for delete to %I using (organization_id = current_org_id())',
        v_owner);
    end
    $$
  `.execute(db);
}
