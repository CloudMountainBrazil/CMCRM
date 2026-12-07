import { Kysely, sql } from "kysely";

/**
 * CRM-AUDG (07/12/2026) — fecha DELETE e TRUNCATE do `audit_log` (achado do AUD-341: a 0141 só
 * guardava UPDATE; o dono da tabela e o superusuário apagavam linhas sem rastro).
 *
 * Quem apaga o `audit_log` hoje, de forma legítima, é só a role `cmcrm_retention` (0038): a retenção
 * por idade (`retention-sweep.ts`) e a purga LGPD do titular (`purgeSubjectAuditTrail`). Isso fica:
 *
 * 1. BEFORE DELETE (por linha) recusa, EXCETO quando (a) a exclusão vem de `audit_log_retention_purge`
 *    (a função marca a transação com o GUC `cmcrm.audit_retention = on`, valor local e zerado antes
 *    de sair) ou (b) `current_user = cmcrm_retention` (a purga LGPD, que apaga por titular e não por
 *    idade; mesma confiança que a 0141 dá a essa role para o UPDATE). `cmcrm_app` não tem DELETE e
 *    continua sem; dono, migrator e superusuário passam a ser barrados.
 * 2. BEFORE TRUNCATE (statement) recusa sempre, inclusive TRUNCATE ... CASCADE vindo de `users`.
 *    TRUNCATE é revogado das roles de aplicação (`cmcrm_app`, `cmcrm_retention`, `cmcrm_bootstrap`,
 *    `cmcrm_iam_admin`); nenhuma o tinha, o REVOKE é cinto e suspensório.
 * 3. `audit_log_retention_purge(cutoff)` é SECURITY DEFINER: apaga SÓ linhas do tenant corrente
 *    (`current_org_id()`) com `created_at < cutoff`, recusa cutoff nulo ou no futuro, e só
 *    `cmcrm_retention` tem EXECUTE. O GUC não é segredo (quem tem SET pode ajustá-lo): a defesa é
 *    que `cmcrm_app` não tem DELETE e a função é a única porta do dono/migrator, que não deletam
 *    mais por fora. Superusuário sempre pode desligar o gatilho; a guarda cobre erro e acidente,
 *    não um administrador de banco hostil (o encadeamento verificável, lote "b", é que cobre isso).
 *
 * Como o dono está sob FORCE RLS e só `cmcrm_retention` tem policy de DELETE, a migration cria a
 * policy equivalente para o dono (quem roda a migration), senão a função apagaria 0 linhas num
 * banco em que o dono não é superusuário.
 *
 * Exige o DONO de `audit_log` (a mesma identidade das migrations 0090/0141); superusuário não é
 * necessário. Reversível: `down()` volta ao estado da 0148.
 */
const APP_ROLES = ["cmcrm_app", "cmcrm_retention", "cmcrm_bootstrap", "cmcrm_iam_admin"];

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function audit_log_guard_delete() returns trigger
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      if coalesce(current_setting('cmcrm.audit_retention', true), 'off') = 'on'
         or current_user = 'cmcrm_retention' then
        return old;
      end if;
      raise exception 'audit_log e imutavel: DELETE so pela retencao (audit_log_retention_purge) ou pela role cmcrm_retention (role atual: %)', current_user
        using errcode = '42501';
    end
    $$
  `.execute(db);
  await sql`
    create trigger audit_log_guard_delete before delete on audit_log
    for each row execute function audit_log_guard_delete()
  `.execute(db);

  await sql`
    create or replace function audit_log_guard_truncate() returns trigger
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      raise exception 'audit_log e imutavel: TRUNCATE nao e permitido' using errcode = '42501';
    end
    $$
  `.execute(db);
  await sql`
    create trigger audit_log_guard_truncate before truncate on audit_log
    for each statement execute function audit_log_guard_truncate()
  `.execute(db);
  for (const role of APP_ROLES) {
    await sql`
      do $$ begin
        if exists (select 1 from pg_roles where rolname = ${sql.lit(role)}) then
          execute format('revoke truncate on audit_log from %I', ${sql.lit(role)});
        end if;
      end $$
    `.execute(db);
  }

  await sql`
    create or replace function audit_log_retention_purge(p_cutoff timestamptz) returns bigint
    language plpgsql
    security definer
    set search_path = pg_catalog, public
    as $$
    declare
      n bigint;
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
  await sql`revoke all on function audit_log_retention_purge(timestamptz) from public`.execute(db);
  await sql`grant execute on function audit_log_retention_purge(timestamptz) to cmcrm_retention`.execute(
    db,
  );
  await sql`
    do $$ begin
      execute format(
        'create policy audit_log_owner_retention_delete on audit_log for delete to %I using (organization_id = current_org_id())',
        current_user);
    end $$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists audit_log_owner_retention_delete on audit_log`.execute(db);
  await sql`drop function if exists audit_log_retention_purge(timestamptz)`.execute(db);
  await sql`drop trigger if exists audit_log_guard_truncate on audit_log`.execute(db);
  await sql`drop function if exists audit_log_guard_truncate()`.execute(db);
  await sql`drop trigger if exists audit_log_guard_delete on audit_log`.execute(db);
  await sql`drop function if exists audit_log_guard_delete()`.execute(db);
}
