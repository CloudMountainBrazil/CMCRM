import { Kysely, sql } from "kysely";

/**
 * AUD11 (03/12/2026) — a purga do titular passa a ANONIMIZAR a trilha de registros de negócio em
 * vez de apagá-la (regressão do AUD9, revisão da SEGINFO): eliminar um usuário que é dono de uma
 * oportunidade, criador de uma tarefa etc. não pode apagar a trilha do negócio de outro cliente.
 *
 * Anonimizar é UPDATE só da coluna `changes`, e `cmcrm_retention` tinha apenas SELECT e DELETE.
 * Esta migration dá a ela exatamente `UPDATE (changes)` e uma policy de UPDATE por organização
 * (mesmo escopo da de DELETE da 0038). Nenhuma outra coluna do ledger (ação, ator, data, entidade)
 * pode ser alterada por ela. `cmcrm_app` continua sem UPDATE.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`grant update (changes) on audit_log to cmcrm_retention`.execute(db);
  await sql`
    create policy audit_log_retention_update on audit_log for update to cmcrm_retention
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists audit_log_retention_update on audit_log`.execute(db);
  await sql`revoke update (changes) on audit_log from cmcrm_retention`.execute(db);
}
