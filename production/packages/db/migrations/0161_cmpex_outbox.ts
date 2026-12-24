import { sql, type Kysely } from "kysely";

/**
 * CMPEX F7, K1-CRM-B (17/12/2026) — o outbox de eventos de venda para o CMPEX (contrato CMCRM.v2)
 * e a revisão contígua por oportunidade. SÓ ADITIVA: duas tabelas, quatro funções, dois gatilhos.
 * Não toca `audit_log`, a cadeia de hash (0158) nem `opportunity_stage_history`.
 *
 * ## Por que gatilho de banco, e não chamada nos serviços
 * Os escritores de `opportunities` são mais de dez (moveStage, update, assignOwner, criação pelo
 * PreSales, evento do PreSales, remove, transferência em massa ao desligar usuário...). Uma chamada
 * por escritor esquece o próximo que alguém escrever. O gatilho pega todos, na MESMA transação do
 * fato: sem o fato não existe a linha, e sem a linha não existe o fato.
 *
 * ## O que o gatilho grava
 * Uma linha em `cmpex_outbox` com os BYTES EXATOS do envelope (`payload_bytes`, bytea) e o sha256
 * deles. Os bytes são montados aqui, no instante do fato, e nunca mais reescritos (um gatilho
 * BEFORE UPDATE recusa mudar qualquer coluna do conteúdo): repetir a entrega envia os mesmos
 * bytes, e o CMPEX decide "repetição neutra" ou "conteúdo divergente" comparando-os.
 *
 * ## Revisão contígua
 * `cmpex_opportunity_revisions` guarda o último número por oportunidade. O gatilho faz
 * `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`: trava a linha (duas transações da mesma
 * oportunidade se enfileiram) e, se a transação desfaz, o número volta junto. Revisões 1, 2, 3...
 * sem buraco. Vários efeitos na mesma transação saem em revisões consecutivas, em ordem fixa
 * (status/etapa, valor, dono).
 *
 * ## Só grava para quem ligou
 * `cmpex_enabled(org)` lê `integration_settings` (`integration_key = 'cmpex'`, `enabled`). Sem a
 * linha ou desligada: o gatilho retorna na primeira instrução. Organização sem CMPEX paga zero.
 * Oportunidade de aditivo (`kind = 'addendum'`, coluna da 0163) é ignorada: senão o CMPEX
 * receberia de volta o aditivo que ele mesmo mandou. Lido por `to_jsonb(NEW)`, de modo que a
 * 0161 funciona antes de a coluna existir.
 *
 * ## SECURITY DEFINER
 * `cmcrm_retention`, `cmcrm_iam_admin` e outros papéis também escrevem em `opportunities`; o
 * gatilho não pode depender de GRANT deles em tabela nova. As funções rodam com o dono da
 * migration, `search_path` fixo e sem SQL dinâmico. O tenant continua vindo de `app.current_org_id`
 * (RLS FORCE vale para o dono): fora de contexto de tenant `cmpex_enabled` enxerga zero linhas e o
 * gatilho não emite nada.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  // Mesmos tetos do executor (`migrate-limits.ts`), escritos aqui para o squawk os ver.
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    create table cmpex_opportunity_revisions (
      organization_id uuid not null references organizations(id) on delete cascade,
      opportunity_id uuid not null,
      last_revision bigint not null check (last_revision >= 1),
      updated_at timestamptz not null default now(),
      primary key (organization_id, opportunity_id)
    )
  `.execute(db);

  await sql`
    create table cmpex_outbox (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      organization_id uuid not null references organizations(id) on delete cascade,
      event_id uuid not null,
      opportunity_id uuid not null,
      revision bigint not null check (revision >= 1),
      event_type text not null,
      payload_bytes bytea not null,
      payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
      dedupe_key text,
      state text not null default 'pending',
      attempts bigint not null default 0,
      next_attempt_at timestamptz not null default now(),
      last_error_code text,
      delivered_at timestamptz,
      receipt jsonb,
      occurred_at timestamptz not null default now(),
      created_at timestamptz not null default now(),
      constraint cmpex_outbox_state_check check (state in ('pending','sent','rejected','paused')),
      constraint cmpex_outbox_type_check check (event_type in (
        'opportunity.won','opportunity.reopened','opportunity.lost','opportunity.archived',
        'opportunity.value_changed','opportunity.stage_changed','opportunity.owner_changed',
        'proposal.accepted')),
      constraint cmpex_outbox_event_uq unique (organization_id, event_id),
      constraint cmpex_outbox_revision_uq unique (organization_id, opportunity_id, revision),
      constraint cmpex_outbox_seq_uq unique (seq)
    )
  `.execute(db);
  await sql`create unique index cmpex_outbox_dedupe_uidx on cmpex_outbox (organization_id, dedupe_key) where dedupe_key is not null`.execute(
    db,
  );
  await sql`create index cmpex_outbox_due_idx on cmpex_outbox (organization_id, next_attempt_at) where state = 'pending'`.execute(
    db,
  );
  await sql`create index cmpex_outbox_org_seq_idx on cmpex_outbox (organization_id, seq)`.execute(
    db,
  );

  for (const tabela of ["cmpex_opportunity_revisions", "cmpex_outbox"]) {
    await sql.raw(`alter table ${tabela} enable row level security`).execute(db);
    await sql.raw(`alter table ${tabela} force row level security`).execute(db);
    await sql
      .raw(
        `create policy ${tabela}_select on ${tabela} for select using (organization_id = current_org_id())`,
      )
      .execute(db);
    await sql
      .raw(
        `create policy ${tabela}_insert on ${tabela} for insert with check (organization_id = current_org_id())`,
      )
      .execute(db);
    await sql
      .raw(
        `create policy ${tabela}_update on ${tabela} for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`,
      )
      .execute(db);
  }
  // O drenador roda sem sessão de usuário e descobre QUAIS organizações têm evento devido (só a
  // coluna organization_id é lida; todo o resto passa por withTenant por organização).
  await sql`create policy cmpex_outbox_select_scheduler on cmpex_outbox for select using (current_setting('app.is_scheduler', true) = 'true')`.execute(
    db,
  );
  // Sem DELETE para o papel da aplicação: o fato não se apaga.
  await sql`grant select on cmpex_opportunity_revisions to cmcrm_app`.execute(db);
  await sql`grant select, update on cmpex_outbox to cmcrm_app`.execute(db);

  // O conteúdo da linha é imutável. Só estado de entrega muda.
  await sql`
    create function cmpex_outbox_guard_update() returns trigger language plpgsql as $$
    begin
      if new.id is distinct from old.id
         or new.seq is distinct from old.seq
         or new.organization_id is distinct from old.organization_id
         or new.event_id is distinct from old.event_id
         or new.opportunity_id is distinct from old.opportunity_id
         or new.revision is distinct from old.revision
         or new.event_type is distinct from old.event_type
         or new.payload_bytes is distinct from old.payload_bytes
         or new.payload_sha256 is distinct from old.payload_sha256
         or new.dedupe_key is distinct from old.dedupe_key
         or new.occurred_at is distinct from old.occurred_at then
        raise exception 'cmpex_outbox: o conteudo do evento e imutavel (so o estado de entrega muda)'
          using errcode = '55000';
      end if;
      return new;
    end
    $$
  `.execute(db);
  await sql`create trigger cmpex_outbox_guard_update before update on cmpex_outbox for each row execute function cmpex_outbox_guard_update()`.execute(
    db,
  );

  await sql`
    create function cmpex_enabled(p_org uuid) returns boolean
    language sql stable security definer set search_path = pg_catalog, public as $$
      select coalesce(
        (select s.enabled from integration_settings s
          where s.organization_id = p_org and s.integration_key = 'cmpex'),
        false)
    $$
  `.execute(db);

  // Os campos comuns a todo evento: cliente, moeda, valor, documento e país da empresa, mais a
  // proveniência da proposta aceita MAIS RECENTE (L9) quando houver.
  await sql`
    create function cmpex_dados_base(p_org uuid, p_opp uuid, p_company uuid, p_currency text, p_value numeric)
    returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public as $$
    declare
      v_dados jsonb;
      v_tax text;
      v_pais text;
      v_prop record;
    begin
      select nullif(btrim(c.tax_id), '') into v_tax from companies c
        where c.organization_id = p_org and c.id = p_company;
      -- organizations.country guarda o NOME do país (padrão 'Brasil'); o contrato leva ISO 3166-1
      -- alfa-2. Só o que se mapeia com certeza sai: 'Brasil'/'Brazil' e valores já ISO-2.
      select case
               when upper(btrim(o.country)) ~ '^[A-Z]{2}$' then upper(btrim(o.country))
               when lower(btrim(o.country)) in ('brasil', 'brazil') then 'BR'
             end
        into v_pais from organizations o where o.id = p_org;
      v_dados := jsonb_build_object(
        'cliente', p_company::text,
        'moeda', p_currency,
        'valor', p_value::numeric(14,2)::text);
      if v_tax is not null then v_dados := v_dados || jsonb_build_object('documento', v_tax); end if;
      if v_pais is not null then v_dados := v_dados || jsonb_build_object('pais', v_pais); end if;

      select pp.presales_proposal_id, pp.presales_version, d.demand_ref
        into v_prop
        from proposals p
        join presales_proposal_provenance pp
          on pp.organization_id = p.organization_id and pp.proposal_id = p.id
        join presales_demands d
          on d.organization_id = pp.organization_id and d.id = pp.demand_id
       where p.organization_id = p_org and p.opportunity_id = p_opp and p.status = 'aceita'
       order by p.updated_at desc, p.created_at desc, p.id desc
       limit 1;
      if found then
        v_dados := v_dados || jsonb_build_object(
          'proposta', v_prop.presales_proposal_id,
          'revisao_proposta', v_prop.presales_version::text,
          'demanda', v_prop.demand_ref);
      end if;
      return v_dados;
    end
    $$
  `.execute(db);

  // Aloca a revisão, congela os bytes e grava a linha. Chamada só pelos gatilhos.
  await sql`
    create function cmpex_emit(
      p_org uuid, p_opp uuid, p_tipo text, p_situacao text, p_dados jsonb, p_dedupe text default null)
    returns void
    language plpgsql security definer set search_path = pg_catalog, public as $$
    declare
      v_rev bigint;
      v_event uuid := gen_random_uuid();
      v_corr text;
      v_slug text;
      v_env jsonb;
      v_bytes bytea;
    begin
      if p_dedupe is not null and exists (
        select 1 from cmpex_outbox where organization_id = p_org and dedupe_key = p_dedupe) then
        return;
      end if;
      select slug into v_slug from organizations where id = p_org;
      if v_slug is null then return; end if;

      insert into cmpex_opportunity_revisions as r (organization_id, opportunity_id, last_revision)
        values (p_org, p_opp, 1)
        on conflict (organization_id, opportunity_id)
        do update set last_revision = r.last_revision + 1, updated_at = now()
        returning r.last_revision into v_rev;

      -- Uma correlação por transação: os efeitos do mesmo clique compartilham o identificador.
      v_corr := nullif(current_setting('app.cmpex_correlation', true), '');
      if v_corr is null then
        v_corr := gen_random_uuid()::text;
        perform set_config('app.cmpex_correlation', v_corr, true);
      end if;

      v_env := jsonb_build_object(
        'evento', v_event::text,
        'revisao', v_rev::text,
        'correlacao', v_corr,
        'ocorrido_em', to_char(transaction_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'origem', 'CMCRM',
        'dados', p_dados || jsonb_build_object(
          'oportunidade', p_opp::text, 'revisao', v_rev::text, 'situacao', p_situacao),
        'tipo', p_tipo,
        'organizacao', v_slug,
        'versao_esquema', '2.0');
      v_bytes := convert_to(v_env::text, 'UTF8');

      insert into cmpex_outbox (
        organization_id, event_id, opportunity_id, revision, event_type,
        payload_bytes, payload_sha256, dedupe_key, occurred_at)
      values (
        p_org, v_event, p_opp, v_rev, p_tipo,
        v_bytes, encode(sha256(v_bytes), 'hex'), p_dedupe, transaction_timestamp());
    end
    $$
  `.execute(db);

  await sql`
    create function cmpex_capture_opportunity() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public as $$
    declare
      v_base jsonb;
      v_etapa jsonb;
      v_status_event boolean := false;
      v_st record;
    begin
      if coalesce(to_jsonb(new)->>'kind', 'standard') = 'addendum' then return null; end if;
      if not cmpex_enabled(new.organization_id) then return null; end if;

      select s.name, s.type into v_st from stages s
        where s.organization_id = new.organization_id and s.id = new.stage_id;
      v_etapa := jsonb_build_object(
        'etapa', new.stage_id::text,
        'etapa_nome', coalesce(v_st.name, ''),
        'etapa_tipo', coalesce(v_st.type, 'aberta'));
      v_base := cmpex_dados_base(new.organization_id, new.id, new.company_id, new.currency, new.value);

      if tg_op = 'INSERT' then
        if new.status = 'ganha' and new.deleted_at is null then
          perform cmpex_emit(new.organization_id, new.id, 'opportunity.won', 'ganha', v_base || v_etapa);
        end if;
        return null;
      end if;

      -- UPDATE
      if old.deleted_at is not null then return null; end if;
      if new.deleted_at is not null then
        perform cmpex_emit(new.organization_id, new.id, 'opportunity.archived', 'arquivada', v_base);
        return null;
      end if;

      if old.status is distinct from new.status then
        if new.status = 'ganha' then
          perform cmpex_emit(new.organization_id, new.id, 'opportunity.won', 'ganha', v_base || v_etapa);
          v_status_event := true;
        elsif new.status = 'perdida' then
          perform cmpex_emit(new.organization_id, new.id, 'opportunity.lost', 'perdida', v_base || v_etapa);
          v_status_event := true;
        elsif new.status = 'aberta' and old.status in ('ganha', 'perdida') then
          perform cmpex_emit(new.organization_id, new.id, 'opportunity.reopened', 'reaberta', v_base || v_etapa);
          v_status_event := true;
        end if;
      end if;

      if not v_status_event and old.stage_id is distinct from new.stage_id then
        perform cmpex_emit(new.organization_id, new.id, 'opportunity.stage_changed', 'alterada', v_base || v_etapa);
      end if;

      if not v_status_event
         and (old.value is distinct from new.value or old.currency is distinct from new.currency) then
        perform cmpex_emit(new.organization_id, new.id, 'opportunity.value_changed', 'alterada', v_base);
      end if;

      if old.owner_user_id is distinct from new.owner_user_id then
        perform cmpex_emit(new.organization_id, new.id, 'opportunity.owner_changed', 'alterada',
          v_base || jsonb_build_object('dono', new.owner_user_id::text));
      end if;
      return null;
    end
    $$
  `.execute(db);

  await sql`
    create trigger cmpex_capture_opportunity
      after insert or update of stage_id, status, value, currency, owner_user_id, deleted_at
      on opportunities
      for each row execute function cmpex_capture_opportunity()
  `.execute(db);

  // `proposals.status = 'aceita'` só chega pelo PreSales, e a linha de proveniência é gravada
  // DEPOIS da proposta, na mesma transação. Gatilho adiado (na hora do commit) para enxergá-la.
  // `dedupe_key` impede dois eventos para a mesma proposta se ela for tocada mais de uma vez.
  await sql`
    create function cmpex_capture_proposal() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public as $$
    declare
      v_opp record;
      v_prov record;
      v_dados jsonb;
    begin
      if new.status <> 'aceita' then return null; end if;
      if not cmpex_enabled(new.organization_id) then return null; end if;
      select o.id, o.company_id, o.deleted_at, coalesce(to_jsonb(o)->>'kind', 'standard') as kind
        into v_opp from opportunities o
        where o.organization_id = new.organization_id and o.id = new.opportunity_id;
      if not found or v_opp.kind = 'addendum' or v_opp.deleted_at is not null then return null; end if;
      select pp.presales_proposal_id, pp.presales_version, d.demand_ref into v_prov
        from presales_proposal_provenance pp
        join presales_demands d on d.organization_id = pp.organization_id and d.id = pp.demand_id
       where pp.organization_id = new.organization_id and pp.proposal_id = new.id;
      if not found then return null; end if;
      v_dados := cmpex_dados_base(new.organization_id, new.opportunity_id, v_opp.company_id,
                                  new.currency, new.total_value)
        || jsonb_build_object(
          'proposta', v_prov.presales_proposal_id,
          'revisao_proposta', v_prov.presales_version::text,
          'demanda', v_prov.demand_ref);
      perform cmpex_emit(new.organization_id, new.opportunity_id, 'proposal.accepted',
        'proposta_aceita', v_dados,
        'proposal.accepted:' || new.id::text || ':' || v_prov.presales_version::text);
      return null;
    end
    $$
  `.execute(db);

  await sql`
    create constraint trigger cmpex_capture_proposal
      after insert or update of status on proposals
      deferrable initially deferred
      for each row execute function cmpex_capture_proposal()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists cmpex_capture_proposal on proposals`.execute(db);
  await sql`drop trigger if exists cmpex_capture_opportunity on opportunities`.execute(db);
  await sql`drop function if exists cmpex_capture_proposal()`.execute(db);
  await sql`drop function if exists cmpex_capture_opportunity()`.execute(db);
  await sql`drop function if exists cmpex_emit(uuid, uuid, text, text, jsonb, text)`.execute(db);
  await sql`drop function if exists cmpex_dados_base(uuid, uuid, uuid, text, numeric)`.execute(db);
  await sql`drop function if exists cmpex_enabled(uuid)`.execute(db);
  await sql`drop table if exists cmpex_outbox`.execute(db);
  await sql`drop function if exists cmpex_outbox_guard_update()`.execute(db);
  await sql`drop table if exists cmpex_opportunity_revisions`.execute(db);
}
