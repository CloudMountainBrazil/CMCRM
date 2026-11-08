import { Kysely, sql } from "kysely";

/**
 * CMCRM-004 (QA E2E 08/11/2026): convite de usuário não gerava linha "Criação" em `audit_log`
 * porque `audit_users`/`audit_teams` (migration 0013) nunca dispararam em `AFTER INSERT` — na
 * época, o pool `cmcrm_bootstrap` (que insere o admin/equipe fundadores sem `organization_id`
 * de contexto ainda) não tinha GRANT de INSERT em `audit_log`, e um trigger `AFTER INSERT`
 * nessas duas tabelas quebraria `OrganizationsService.bootstrap()` com "permission denied for
 * table audit_log".
 *
 * Essa ressalva ficou obsoleta sem que ninguém voltasse para fechá-la: as migrations 0048/0049
 * já deram a `cmcrm_bootstrap` GRANT INSERT + policy `organization_id = current_org_id()` em
 * `audit_log`, e `OrganizationsService.bootstrap()` já roda a criação do admin/equipe dentro de
 * `withTenant(this.bootstrapDb, { organizationId })` — `current_org_id()` já está setada antes
 * desses INSERTs (mesmo idioma que `approval_tiers`/`taxonomy_terms` já usam com `AFTER INSERT`
 * desde a 0042/0043). Religar o INSERT agora é seguro.
 *
 * `users` usa `audit_log_capture_users()` (migration 0088), que já redige `password_hash` tanto
 * em `old` quanto em `new` *independente* de `tg_op` — bastava ligar o INSERT ao trigger para o
 * convite passar a auditar sem nunca ter copiado o hash. `teams` não tem coluna sensível e
 * continua na função genérica `audit_log_capture()` (já grava `request_id`/`trace_id` desde a
 * migration 0035, por nome de função, sem precisar de outro `CREATE OR REPLACE`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_users on users`.execute(db);
  await sql`
    create trigger audit_users after insert or update or delete on users
    for each row execute function audit_log_capture_users()
  `.execute(db);

  await sql`drop trigger if exists audit_teams on teams`.execute(db);
  await sql`
    create trigger audit_teams after insert or update or delete on teams
    for each row execute function audit_log_capture()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_teams on teams`.execute(db);
  await sql`
    create trigger audit_teams after update or delete on teams
    for each row execute function audit_log_capture()
  `.execute(db);

  await sql`drop trigger if exists audit_users on users`.execute(db);
  await sql`
    create trigger audit_users after update or delete on users
    for each row execute function audit_log_capture_users()
  `.execute(db);
}
