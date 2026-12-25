import { sql, type Kysely } from "kysely";

/**
 * Primeiro administrador pela tela (dono, 25/12/2026; contrato de máquina do CMIaM,
 * ESPEC-PRIMEIRO-ADMIN, "CONTRATO DE MÁQUINA FINAL (2B)"): a instalação NOVA nasce `managed`, sem
 * conta nenhuma, e o CMIaM escolhe quem administra.
 *
 * `iam_integration.first_admin`:
 *  - `null`: instalação que já existia (ou pareada à mão): porta fechada, nada muda para ela;
 *  - `open`: nasceu integrada e nenhum administrador entrou;
 *  - `closed`: o primeiro administrador entrou. NUNCA volta.
 * `first_admin_external_id`: a pessoa reservada enquanto a porta está aberta.
 *
 * O banco é a última barreira: com a porta aberta só abre sessão a pessoa reservada, e só se já for
 * `org_admin`; essa sessão fecha a porta e a conta vira o e-mail mestre, sem o qual não há
 * emergência no servidor.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);

  await sql`alter table iam_integration add column first_admin text`.execute(db);
  await sql`alter table iam_integration add column first_admin_external_id uuid`.execute(db);
  await sql`alter table iam_integration add constraint iam_integration_first_admin_check
    check (first_admin in ('open', 'closed')) not valid`.execute(db);

  // `iam_integration` está sob FORCE RLS e só `cmcrm_iam_admin` tem policy de escrita: as funções
  // SECURITY DEFINER abaixo rodam como o dono da tabela, que precisa das próprias policies.
  await sql`create policy iam_integration_owner_insert on iam_integration
    for insert to current_user with check (organization_id = current_org_id())`.execute(db);
  await sql`create policy iam_integration_owner_update on iam_integration
    for update to current_user
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())`.execute(db);

  // Só organização SEM conta nenhuma e sem linha de integração: não religa modo de quem existe.
  await sql`
    create function iam_nascer_integrado(p_organization_id uuid) returns void
    language plpgsql security definer set search_path = pg_catalog, public
    as $$
    begin
      if exists (select 1 from users where organization_id = p_organization_id) then
        raise exception 'iam_nascer_integrado: a organização já tem conta';
      end if;
      insert into iam_integration
        (organization_id, integration_mode, first_admin, contract_version, changed_by_kind)
      values (p_organization_id, 'managed', 'open', '1', 'os_operator');
    end
    $$
  `.execute(db);
  await sql`revoke all on function iam_nascer_integrado(uuid) from public`.execute(db);
  await sql`grant execute on function iam_nascer_integrado(uuid) to cmcrm_bootstrap`.execute(db);

  // O modo gerido roda como `cmcrm_app`, que não escreve em `iam_integration`: só esta porta.
  await sql`
    create function iam_first_admin_reservar(p_organization_id uuid, p_external_id uuid)
    returns void language plpgsql security definer set search_path = pg_catalog, public
    as $$
    begin
      update iam_integration set first_admin_external_id = p_external_id
       where organization_id = p_organization_id and first_admin = 'open';
      if not found then
        raise exception 'iam_first_admin_reservar: a porta está fechada';
      end if;
    end
    $$
  `.execute(db);
  await sql`revoke all on function iam_first_admin_reservar(uuid, uuid) from public`.execute(db);
  await sql`grant execute on function iam_first_admin_reservar(uuid, uuid) to cmcrm_app`.execute(
    db,
  );

  await sql`
    create function iam_first_admin_na_sessao() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
    as $$
    declare
      v_reservada uuid;
      v_antes text := coalesce(current_setting('app.current_org_id', true), '');
    begin
      -- \`user_sessions\` não tem RLS e o login a escreve fora de contexto: o dono das tabelas daqui
      -- está sob FORCE RLS e, sem a organização, não veria a porta.
      perform set_config('app.current_org_id', new.organization_id::text, true);
      select first_admin_external_id into v_reservada from iam_integration
       where organization_id = new.organization_id and first_admin = 'open'
         for update;
      if not found then
        perform set_config('app.current_org_id', v_antes, true);
        return new;
      end if;
      if not exists (
        select 1 from users u
          join iam_account_link l
            on l.organization_id = u.organization_id and l.local_user_id = u.id
         where u.id = new.user_id and u.organization_id = new.organization_id
           and u.role = 'org_admin' and u.status = 'ativo'
           and l.status = 'active' and l.external_id = v_reservada
      ) then
        raise exception 'first_admin_open';
      end if;
      update iam_integration set first_admin = 'closed'
       where organization_id = new.organization_id;
      update users set is_master_email = true
       where id = new.user_id
         and not exists (select 1 from users m
                          where m.organization_id = new.organization_id and m.is_master_email);
      insert into audit_log
        (organization_id, action, entity_table, entity_id, changes, actor_service)
      values (new.organization_id, 'iam.first_admin_closed', 'iam_integration',
              new.organization_id,
              jsonb_build_object('external_id', v_reservada, 'local_user_id', new.user_id,
                                 'actor_human', jsonb_build_object('external_id', v_reservada)),
              'cmiam');
      perform set_config('app.current_org_id', v_antes, true);
      return new;
    end
    $$
  `.execute(db);
  await sql`create trigger iam_first_admin_sessao before insert on user_sessions
    for each row execute function iam_first_admin_na_sessao()`.execute(db);

  await sql`
    create function iam_first_admin_permanente() returns trigger
    language plpgsql set search_path = pg_catalog, public
    as $$
    begin
      if new.first_admin is distinct from old.first_admin
         and not (old.first_admin = 'open' and new.first_admin = 'closed') then
        raise exception 'iam_integration.first_admin só fecha';
      end if;
      return new;
    end
    $$
  `.execute(db);
  await sql`create trigger iam_integration_first_admin_permanente before update on iam_integration
    for each row execute function iam_first_admin_permanente()`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger iam_integration_first_admin_permanente on iam_integration`.execute(db);
  await sql`drop trigger iam_first_admin_sessao on user_sessions`.execute(db);
  await sql`drop function iam_first_admin_permanente()`.execute(db);
  await sql`drop function iam_first_admin_na_sessao()`.execute(db);
  await sql`drop function iam_first_admin_reservar(uuid, uuid)`.execute(db);
  await sql`drop function iam_nascer_integrado(uuid)`.execute(db);
  await sql`drop policy iam_integration_owner_update on iam_integration`.execute(db);
  await sql`drop policy iam_integration_owner_insert on iam_integration`.execute(db);
  await sql`alter table iam_integration drop column first_admin_external_id`.execute(db);
  await sql`alter table iam_integration drop column first_admin`.execute(db);
}
