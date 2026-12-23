import { sql, type Kysely } from "kysely";

/**
 * NINGUÉM APAGA TRILHA (dono, 14/12/2026). Duas tabelas do CMIaM são registro do que aconteceu e
 * deixam de ser apagadas aos 90 dias:
 *
 *  - `iam_contingency_event`: cada login, código e liberação de contingência (lido pela
 *    reconciliação P06 enquanto pendente; depois é histórico);
 *  - `iam_event_outbox`: quem desligou ou eliminou quem neste produto, e se o CMIaM foi avisado.
 *    É fila (o drenador lê o pendente) E registro, então fica.
 *
 * O código deixou de apagar; aqui o banco também recusa. `iam_applied_operation` e `iam_machine_jti`
 * continuam com limpeza: são memória de idempotência e anti-replay (a operação vai ao `audit_log`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`revoke delete on iam_event_outbox from cmcrm_app`.execute(db);
  await sql`revoke delete on iam_contingency_event from cmcrm_retention`.execute(db);
  await sql`drop policy if exists iam_contingency_event_retention_delete on iam_contingency_event`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`grant delete on iam_event_outbox to cmcrm_app`.execute(db);
  await sql`grant delete on iam_contingency_event to cmcrm_retention`.execute(db);
  await sql`create policy iam_contingency_event_retention_delete on iam_contingency_event for delete to cmcrm_retention using (organization_id = current_org_id())`.execute(
    db,
  );
}
