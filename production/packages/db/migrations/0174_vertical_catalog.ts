import { sql, type Kysely } from "kysely";

/**
 * Vertical e subvertical da oportunidade (dono, 23/12/2026). Catálogo em dois níveis por
 * organização; o CMCRM manda na lista e a entrega ao CMPCP (contrato em
 * `docs/04-INTEGRACOES.md`). SÓ ADITIVA; a coluna de texto `opportunities.vertical` fica como está.
 *
 * - FK composta com `organization_id`: o banco recusa item de outra organização (FK simples não
 *   olha RLS) e subvertical de outra vertical.
 * - Item usado alguma vez (`first_used_at`) não se exclui, só se desativa; a trava é do banco.
 * - `vertical_catalog_state.version` sobe a cada mudança da lista: é o `catalog_version` do contrato.
 * - As restrições em `opportunities` nascem `not valid`; a 0175 as valida.
 */
const TABELAS = ["verticals", "subverticals"] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);

  await sql`
    create table verticals (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      name text not null check (btrim(name) <> '' and char_length(name) <= 120),
      name_key text not null check (name_key <> ''),
      sort_order integer not null default 0,
      is_active boolean not null default true,
      first_used_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint verticals_name_uq unique (organization_id, name_key),
      constraint verticals_org_id_uq unique (organization_id, id)
    )
  `.execute(db);
  await sql`
    create table subverticals (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      vertical_id uuid not null,
      name text not null check (btrim(name) <> '' and char_length(name) <= 120),
      name_key text not null check (name_key <> ''),
      sort_order integer not null default 0,
      is_active boolean not null default true,
      first_used_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint subverticals_vertical_fkey foreign key (organization_id, vertical_id)
        references verticals (organization_id, id) on delete cascade,
      constraint subverticals_name_uq unique (organization_id, vertical_id, name_key),
      constraint subverticals_org_vertical_id_uq unique (organization_id, vertical_id, id)
    )
  `.execute(db);
  await sql`
    create table vertical_catalog_state (
      organization_id uuid primary key references organizations(id) on delete cascade,
      version bigint not null default 0,
      synced_version bigint,
      peer_supports boolean not null default false,
      synced_at timestamptz,
      last_error text
    )
  `.execute(db);

  await sql`alter table opportunities add column vertical_id uuid, add column subvertical_id uuid`.execute(
    db,
  );
  await sql`
    alter table opportunities
      add constraint opportunities_vertical_fkey foreign key (organization_id, vertical_id)
        references verticals (organization_id, id) not valid,
      add constraint opportunities_subvertical_fkey
        foreign key (organization_id, vertical_id, subvertical_id)
        references subverticals (organization_id, vertical_id, id) not valid,
      add constraint opportunities_subvertical_exige_vertical
        check (subvertical_id is null or vertical_id is not null) not valid
  `.execute(db);

  for (const tabela of [...TABELAS, "vertical_catalog_state"]) {
    const t = sql.table(tabela);
    await sql`alter table ${t} enable row level security`.execute(db);
    await sql`alter table ${t} force row level security`.execute(db);
    for (const [nome, clausula] of [
      ["select", "for select using (organization_id = current_org_id())"],
      ["insert", "for insert with check (organization_id = current_org_id())"],
      [
        "update",
        "for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())",
      ],
      ["delete", "for delete using (organization_id = current_org_id())"],
    ] as const) {
      const politica = sql.id(`${tabela}_${nome}`);
      await sql`create policy ${politica} on ${t} ${sql.raw(clausula)}`.execute(db);
    }
  }
  await sql`grant select, insert, update, delete on verticals, subverticals to cmcrm_app`.execute(
    db,
  );
  await sql`grant select, insert, update on vertical_catalog_state to cmcrm_app`.execute(db);

  // Item usado não se exclui. A exceção é a exclusão da própria organização (cascata).
  await sql`
    create function vertical_catalog_guard() returns trigger language plpgsql as $$
    begin
      if tg_op = 'DELETE' then
        if old.first_used_at is not null
           and exists (select 1 from organizations where id = old.organization_id) then
          raise exception 'item de catalogo ja usado nao se exclui'
            using errcode = 'restrict_violation', constraint = 'vertical_catalog_em_uso';
        end if;
        return old;
      end if;
      if old.first_used_at is not null then new.first_used_at := old.first_used_at; end if;
      new.updated_at := now();
      return new;
    end
    $$
  `.execute(db);
  await sql`
    create function vertical_catalog_bump() returns trigger language plpgsql as $$
    declare
      v_org uuid := case when tg_op = 'DELETE' then old.organization_id else new.organization_id end;
    begin
      if exists (select 1 from organizations where id = v_org) then
        insert into vertical_catalog_state (organization_id, version) values (v_org, 1)
          on conflict (organization_id) do update
          set version = vertical_catalog_state.version + 1;
      end if;
      return null;
    end
    $$
  `.execute(db);
  await sql`
    create function opportunity_vertical_used() returns trigger language plpgsql as $$
    begin
      if new.vertical_id is not null then
        update verticals set first_used_at = now()
          where organization_id = new.organization_id and id = new.vertical_id
            and first_used_at is null;
      end if;
      if new.subvertical_id is not null then
        update subverticals set first_used_at = now()
          where organization_id = new.organization_id and id = new.subvertical_id
            and first_used_at is null;
      end if;
      return null;
    end
    $$
  `.execute(db);

  for (const tabela of TABELAS) {
    const t = sql.table(tabela);
    const guarda = sql.id(`${tabela}_guard`);
    const versao = sql.id(`${tabela}_bump`);
    const trilha = sql.id(`audit_${tabela}`);
    await sql`create trigger ${guarda} before update or delete on ${t} for each row execute function vertical_catalog_guard()`.execute(
      db,
    );
    await sql`create trigger ${versao} after insert or delete or update of name, sort_order, is_active on ${t} for each row execute function vertical_catalog_bump()`.execute(
      db,
    );
    await sql`create trigger ${trilha} after insert or update or delete on ${t} for each row execute function audit_log_capture_ext('', '', 'full')`.execute(
      db,
    );
  }
  await sql`create trigger audit_vertical_catalog_state after insert or update or delete on vertical_catalog_state for each row execute function audit_log_capture_ext('', 'organization_id', 'slim')`.execute(
    db,
  );
  await sql`create trigger opportunities_vertical_used after insert or update of vertical_id, subvertical_id on opportunities for each row execute function opportunity_vertical_used()`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists opportunities_vertical_used on opportunities`.execute(db);
  await sql`alter table opportunities drop constraint if exists opportunities_subvertical_exige_vertical, drop constraint if exists opportunities_subvertical_fkey, drop constraint if exists opportunities_vertical_fkey`.execute(
    db,
  );
  await sql`alter table opportunities drop column if exists subvertical_id, drop column if exists vertical_id`.execute(
    db,
  );
  await sql`drop table if exists vertical_catalog_state`.execute(db);
  await sql`drop table if exists subverticals`.execute(db);
  await sql`drop table if exists verticals`.execute(db);
  await sql`drop function if exists opportunity_vertical_used()`.execute(db);
  await sql`drop function if exists vertical_catalog_bump()`.execute(db);
  await sql`drop function if exists vertical_catalog_guard()`.execute(db);
}
