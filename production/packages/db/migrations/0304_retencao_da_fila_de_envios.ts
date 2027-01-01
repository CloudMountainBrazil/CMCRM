import { sql, type Kysely } from "kysely";

/**
 * LOTE19: a aplicação passa a apagar da fila o concluído há mais de 90 dias (política restritiva:
 * nada além disso sai) e a trocar o retrato guardado, o que exige chave de repetição nova.
 * A trilha de auditoria não muda.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  await q(`create policy fila_retencao on presales_update_sends as restrictive for delete
    to cmcrm_app using (done_at < now() - interval '90 days')`);
  await q(`grant delete, update (idempotency_key) on presales_update_sends to cmcrm_app`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  await q(`revoke delete, update (idempotency_key) on presales_update_sends from cmcrm_app`);
  await q(`drop policy fila_retencao on presales_update_sends`);
}
