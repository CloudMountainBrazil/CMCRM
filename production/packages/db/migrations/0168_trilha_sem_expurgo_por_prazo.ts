import { sql, type Kysely } from "kysely";

/**
 * NINGUÉM APAGA TRILHA (dono, 14/12/2026): sai o expurgo de `audit_log` por prazo. A exceção por
 * prazo é só do CMSaaS.
 *
 * - a role `cmcrm_retention` perde o EXECUTE de `audit_log_retention_purge` (0149);
 * - políticas de prazo já salvas para a trilha são desligadas (a linha fica).
 *
 * O `if` cobre a ordem de integração com a 0165 (`pos-f7-crm`), que remove a função.
 * A eliminação de titular (`audit_log_subject_purge`) não é tocada aqui.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    do $$
    declare o record;
    begin
      if to_regprocedure('audit_log_retention_purge(timestamptz)') is not null then
        revoke execute on function audit_log_retention_purge(timestamptz) from cmcrm_retention;
      end if;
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

/** Devolve só o EXECUTE. As políticas desligadas continuam desligadas. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    do $$ begin
      if to_regprocedure('audit_log_retention_purge(timestamptz)') is not null then
        grant execute on function audit_log_retention_purge(timestamptz) to cmcrm_retention;
      end if;
    end $$
  `.execute(db);
}
