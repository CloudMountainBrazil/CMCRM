import { Kysely, sql } from "kysely";

/**
 * CRM-CADEIA (14/12/2026, decisão do dono, página de pendências, letra A) — trilha de auditoria
 * ENCADEADA: cada linha nova de `audit_log` carrega o hash da anterior da mesma organização, de
 * modo que apagar, trocar ou inserir uma linha no meio da cadeia seja detectável.
 *
 * ## Por onde a cadeia passa
 * `audit_log` recebe INSERT de dois tipos de origem: os gatilhos `audit_log_capture*()` (as ~55
 * tabelas das migrations 0013/0154) e os INSERT explícitos da aplicação (AuditEventService, CMIaM,
 * retention-sweep, permission-profiles). O ponto único por onde TODOS passam é a própria tabela, então
 * o encadeamento é um gatilho BEFORE INSERT em `audit_log`: nenhuma origem precisa mudar e nenhuma
 * origem futura escapa.
 *
 * ## Concorrência
 * A cadeia é por organização (o RLS já separa os tenants). O gatilho pega a linha da organização em
 * `audit_chain_head` com `FOR UPDATE`: gravações simultâneas da MESMA organização se enfileiram até o
 * commit de quem veio primeiro (o número de sequência sai da cabeça, travada) e organizações
 * diferentes não se tocam. O preço é que duas transações da mesma organização que gravam auditoria
 * não correm em paralelo entre o primeiro registro e o commit; um impasse (40P01) é possível quando
 * duas transações travam as mesmas linhas de negócio em ordem inversa — o Postgres derruba uma e ela
 * é tentada de novo, como qualquer impasse.
 *
 * ## O que entra no hash
 * sha256 de `[prev_hash, chain_seq, id, organization_id, actor_user_id, action, entity_table,
 * entity_id, changes, created_at (µs, UTC), request_id, trace_id]` em JSON. A primeira linha da
 * organização aponta para um hash de origem fixo (`audit_chain_genesis`).
 *
 * ## NINGUÉM APAGA TRILHA — o que a migration NÃO faz
 * As linhas antigas (sem `chain_seq`) não são tocadas nem reescritas. A cadeia de cada organização
 * existente começa num MARCO gravado aqui: uma linha `audit.chain.started` que diz quantas linhas
 * anteriores existiam e a data da última. Organizações novas começam na sequência 1 sem marco.
 *
 * ## Mudanças legítimas que a cadeia aceita (e registra)
 * - eliminação por idade/titular (LGPD, 0149): `audit_log_guard_delete` grava uma LÁPIDE
 *   (`audit_chain_tombstone`: sequência + hashes da linha removida), e a verificação atravessa a
 *   lápide. Remoção sem lápide é lacuna na sequência: detectada.
 * - anonimização de `changes` pela retenção (AUD11, 0141) e anulação do `actor_user_id` pela FK
 *   (usuário apagado): a linha ganha `chain_amended = true`; a verificação não recalcula o conteúdo
 *   dela (o encadeamento pelos hashes gravados continua conferido).
 *
 * ## Limite honesto
 * Quem tem a conta dona do banco consegue reescrever tudo e recalcular a cadeia. A cadeia detecta
 * adulteração por aplicação, role comum, engano e script; contra o dono do banco, o `head_hash`
 * devolvido pela verificação deve ser guardado fora (cofre, e-mail do dono) como âncora.
 *
 * ## Reversão
 * `down()` remove gatilho, funções, tabelas e colunas da cadeia e devolve as guardas ao corpo da
 * 0141/0149. As linhas `audit.chain.started` ficam (é trilha: não se apaga).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table audit_log
      add column chain_seq bigint,
      add column prev_hash bytea,
      add column row_hash bytea,
      add column chain_amended boolean not null default false
  `.execute(db);
  await sql`
    create unique index audit_log_chain_seq_uidx on audit_log (organization_id, chain_seq)
      where chain_seq is not null
  `.execute(db);

  // consulta da linha do tempo do negócio e da aba Histórico: por entidade, sem varrer a organização
  await sql`
    create index audit_log_org_entity_idx on audit_log (organization_id, entity_id, created_at desc)
  `.execute(db);

  await sql`
    create table audit_chain_head (
      organization_id uuid primary key,
      last_seq bigint not null,
      last_hash bytea not null,
      updated_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`
    create table audit_chain_tombstone (
      organization_id uuid not null,
      chain_seq bigint not null,
      prev_hash bytea not null,
      row_hash bytea not null,
      reason text not null,
      removed_at timestamptz not null default now(),
      primary key (organization_id, chain_seq)
    )
  `.execute(db);
  // Só as funções SECURITY DEFINER abaixo leem e escrevem aqui; nenhuma role de aplicação tem acesso.
  await sql`revoke all on audit_chain_head from public`.execute(db);
  await sql`revoke all on audit_chain_tombstone from public`.execute(db);

  await sql`
    create or replace function audit_chain_genesis(p_org uuid) returns bytea
    language sql immutable
    set search_path = pg_catalog, public
    as $$ select sha256(convert_to('cmcrm-audit-chain-v1|' || p_org::text, 'UTF8')) $$
  `.execute(db);

  await sql`
    create or replace function audit_chain_hash(r audit_log) returns bytea
    language sql immutable
    set search_path = pg_catalog, public
    as $$
      select sha256(convert_to(jsonb_build_array(
        encode(r.prev_hash, 'hex'), r.chain_seq, r.id, r.organization_id, r.actor_user_id,
        r.action, r.entity_table, r.entity_id, r.changes,
        to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
        r.request_id, r.trace_id
      )::text, 'UTF8'))
    $$
  `.execute(db);

  await sql`
    create or replace function audit_chain_before_insert() returns trigger
    language plpgsql
    security definer
    set search_path = pg_catalog, public
    as $$
    declare
      v_seq bigint;
      v_prev bytea;
    begin
      insert into audit_chain_head (organization_id, last_seq, last_hash)
        values (new.organization_id, 0, audit_chain_genesis(new.organization_id))
        on conflict (organization_id) do nothing;
      select last_seq, last_hash into v_seq, v_prev
        from audit_chain_head where organization_id = new.organization_id for update;
      new.chain_seq := v_seq + 1;
      new.prev_hash := v_prev;
      new.chain_amended := false;
      new.row_hash := audit_chain_hash(new);
      update audit_chain_head
         set last_seq = new.chain_seq, last_hash = new.row_hash, updated_at = now()
       where organization_id = new.organization_id;
      return new;
    end
    $$
  `.execute(db);
  await sql`
    create trigger audit_log_chain before insert on audit_log
    for each row execute function audit_chain_before_insert()
  `.execute(db);

  // --- guardas: a retenção e a FK deixam rastro na cadeia em vez de quebrá-la ------------------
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

  // --- verificação (rota de admin /audit-log/chain/verify) --------------------------------------
  await sql`
    create or replace function audit_chain_verify() returns table (
      ok boolean,
      checked bigint,
      head_seq bigint,
      head_hash text,
      first_broken_seq bigint,
      reason text,
      tombstones bigint,
      amended bigint,
      legacy_rows bigint,
      chain_started_at timestamptz
    )
    language plpgsql
    security definer
    set search_path = pg_catalog, public
    as $$
    declare
      v_org uuid := current_org_id();
      v_bad bigint;
      v_why text;
      v_max_seq bigint;
      v_max_hash bytea;
      v_head audit_chain_head%rowtype;
    begin
      if v_org is null then
        raise exception 'audit_chain_verify: sem organizacao no contexto' using errcode = '22023';
      end if;

      create temporary table if not exists pg_temp.audit_chain_scan (
        seq bigint, prev_hash bytea, row_hash bytea, adulterada boolean
      ) on commit drop;
      truncate pg_temp.audit_chain_scan;
      insert into pg_temp.audit_chain_scan
        select a.chain_seq, a.prev_hash, a.row_hash,
               (not a.chain_amended and audit_chain_hash(a) is distinct from a.row_hash)
          from audit_log a where a.organization_id = v_org and a.chain_seq is not null
        union all
        select t.chain_seq, t.prev_hash, t.row_hash, false
          from audit_chain_tombstone t where t.organization_id = v_org;

      select s.seq, s.motivo into v_bad, v_why from (
        select seq,
               case
                 when adulterada then 'conteudo do registro diverge do hash gravado'
                 when lag_seq is null and (seq <> 1 or prev_hash is distinct from audit_chain_genesis(v_org))
                   then 'inicio da cadeia diferente do esperado'
                 when lag_seq is not null and seq = lag_seq then 'sequencia duplicada'
                 when lag_seq is not null and seq <> lag_seq + 1 then 'registro ausente (lacuna na sequencia)'
                 when lag_seq is not null and prev_hash is distinct from lag_hash then 'encadeamento quebrado'
               end as motivo
          from (
            select seq, prev_hash, adulterada,
                   lag(seq) over (order by seq) as lag_seq,
                   lag(row_hash) over (order by seq) as lag_hash
              from pg_temp.audit_chain_scan
          ) x
      ) s where s.motivo is not null order by s.seq limit 1;

      select seq, row_hash into v_max_seq, v_max_hash
        from pg_temp.audit_chain_scan order by seq desc limit 1;
      select * into v_head from audit_chain_head where organization_id = v_org;

      if v_bad is null then
        if v_max_seq is null and v_head.organization_id is not null and v_head.last_seq > 0 then
          v_bad := v_head.last_seq; v_why := 'cabeca da cadeia sem nenhum registro (cauda removida)';
        elsif v_max_seq is not null and (v_head.organization_id is null
              or v_head.last_seq is distinct from v_max_seq
              or v_head.last_hash is distinct from v_max_hash) then
          v_bad := coalesce(v_head.last_seq, v_max_seq);
          v_why := 'cabeca da cadeia diverge do ultimo registro (cauda removida ou trocada)';
        end if;
      end if;

      return query select
        v_bad is null,
        (select count(*) from pg_temp.audit_chain_scan),
        coalesce(v_head.last_seq, 0::bigint),
        coalesce(encode(v_head.last_hash, 'hex'), encode(audit_chain_genesis(v_org), 'hex')),
        v_bad,
        v_why,
        (select count(*) from audit_chain_tombstone t where t.organization_id = v_org),
        (select count(*) from audit_log a where a.organization_id = v_org and a.chain_amended),
        (select count(*) from audit_log a where a.organization_id = v_org and a.chain_seq is null),
        (select min(a.created_at) from audit_log a where a.organization_id = v_org and a.chain_seq is not null);
    end
    $$
  `.execute(db);
  await sql`revoke all on function audit_chain_verify() from public`.execute(db);
  await sql`grant execute on function audit_chain_verify() to cmcrm_app`.execute(db);

  // --- marco: a cadeia das organizações existentes começa aqui; linhas antigas ficam como estão ---
  await sql`
    do $$
    declare
      o record;
      v_n bigint;
      v_last timestamptz;
    begin
      for o in select id from organizations order by id loop
        perform set_config('app.current_org_id', o.id::text, true);
        select count(*), max(created_at) into v_n, v_last from audit_log where organization_id = o.id;
        insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
          values (o.id, null, 'audit.chain.started', 'audit_log', o.id,
                  jsonb_build_object('evento', jsonb_build_object(
                    'marco', 'inicio_da_cadeia', 'migration', '0158',
                    'linhas_anteriores', v_n, 'ultima_linha_anterior', v_last)));
      end loop;
      perform set_config('app.current_org_id', '', true);
    end
    $$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_log_chain on audit_log`.execute(db);
  await sql`drop function if exists audit_chain_verify()`.execute(db);
  await sql`
    create or replace function audit_log_guard_update() returns trigger
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      if pg_trigger_depth() > 1
         and old.actor_user_id is not null and new.actor_user_id is null
         and (to_jsonb(new) - 'actor_user_id') = (to_jsonb(old) - 'actor_user_id') then
        return new;
      end if;
      if current_user <> 'cmcrm_retention' then
        raise exception 'audit_log e imutavel: UPDATE so pela role cmcrm_retention (role atual: %)', current_user
          using errcode = '42501';
      end if;
      if (to_jsonb(new) - 'changes') is distinct from (to_jsonb(old) - 'changes') then
        raise exception 'audit_log: a retencao so pode alterar a coluna changes'
          using errcode = '42501';
      end if;
      return new;
    end
    $$
  `.execute(db);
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
        return old;
      end if;
      raise exception 'audit_log e imutavel: DELETE so por audit_log_retention_purge ou audit_log_subject_purge (role atual: %)', current_user
        using errcode = '42501';
    end
    $$
  `.execute(db);
  await sql`drop function if exists audit_chain_before_insert()`.execute(db);
  await sql`drop function if exists audit_chain_hash(audit_log)`.execute(db);
  await sql`drop function if exists audit_chain_genesis(uuid)`.execute(db);
  await sql`drop table if exists audit_chain_tombstone`.execute(db);
  await sql`drop table if exists audit_chain_head`.execute(db);
  await sql`drop index if exists audit_log_org_entity_idx`.execute(db);
  await sql`drop index if exists audit_log_chain_seq_uidx`.execute(db);
  await sql`
    alter table audit_log
      drop column if exists chain_amended,
      drop column if exists row_hash,
      drop column if exists prev_hash,
      drop column if exists chain_seq
  `.execute(db);
}
