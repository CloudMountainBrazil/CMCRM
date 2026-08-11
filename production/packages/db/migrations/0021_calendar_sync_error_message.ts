import { Kysely, sql } from "kysely";

/**
 * Fase 11.1 (doc 12), achado INFO da revisão de segurança independente: o poll de calendário
 * das conexões `google`/`microsoft` já existentes (`integration_connections`) atualizava
 * `calendar_sync_cursor`/`calendar_last_synced_at` no erro, mas nunca um erro específico de
 * calendário — sobrescrever `integration_connections.status`/`error_message` (colunas
 * compartilhadas com o e-mail Gmail/Graph da mesma conexão) marcaria a conexão inteira como
 * quebrada por uma falha só do lado do calendário, um bug pior que o gap original. Coluna
 * dedicada, mesmo espírito de `calendar_sync_cursor`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table integration_connections add column calendar_sync_error_message text`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table integration_connections drop column if exists calendar_sync_error_message`.execute(
    db,
  );
}
