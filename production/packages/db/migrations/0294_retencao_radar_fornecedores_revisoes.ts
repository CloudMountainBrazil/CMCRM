import { sql, type Kysely } from "kysely";

/**
 * Retenção de Radar, fornecedores e rascunhos de revisão pelo mecanismo da 0038: a varredura roda
 * como `cmcrm_app`, que não apagava estas tabelas. Nenhuma política nasce ligada.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`grant delete on radar_entries, supplier_events, supplier_isolated to cmcrm_app`.execute(
    db,
  );
  await sql`create policy privacy_delete on document_reviews for delete to cmcrm_app
    using (organization_id = current_org_id()
      and current_setting('app.privacy_operation', true) = 'on')`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy privacy_delete on document_reviews`.execute(db);
  await sql`revoke delete on radar_entries, supplier_events, supplier_isolated from cmcrm_app`.execute(
    db,
  );
}
