import { sql, type Kysely } from "kysely";

/**
 * REV15 B2: nota de versão gravada antes de o sistema conferir a origem continuava na tela. Apaga a
 * cópia local; o próximo sinal de vida a busca de novo e só grava a que conferir.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`update platform_update_state set latest_release_notes_md = null
    where latest_release_notes_md is not null`.execute(db);
}

/** A nota não volta por aqui: é cópia do CMSaaS, que o sinal de vida busca de novo. */
export async function down(): Promise<void> {}
