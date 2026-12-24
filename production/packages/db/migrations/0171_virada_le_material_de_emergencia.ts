import { sql, type Kysely } from "kysely";

/**
 * O relatório da virada (`cmiam-integration cutover-report`, papel `cmcrm_iam_admin`) diz quem está
 * sem acesso de emergência. Só leitura, só das colunas que respondem isso: nem sal, nem MAC, nem
 * código.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    grant select (organization_id, local_user_id, pepper_id, identity_epoch, mfa_required, expires_at)
      on iam_contingency_credential to cmcrm_iam_admin
  `.execute(db);
  await sql`
    grant select (organization_id, local_user_id, identity_epoch, used_at)
      on iam_contingency_code to cmcrm_iam_admin
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    revoke select (organization_id, local_user_id, pepper_id, identity_epoch, mfa_required, expires_at)
      on iam_contingency_credential from cmcrm_iam_admin
  `.execute(db);
  await sql`
    revoke select (organization_id, local_user_id, identity_epoch, used_at)
      on iam_contingency_code from cmcrm_iam_admin
  `.execute(db);
}
