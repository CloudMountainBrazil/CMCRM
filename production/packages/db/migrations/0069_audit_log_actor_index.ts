import { sql, type Kysely } from "kysely";

/**
 * Índice em `audit_log.actor_user_id`.
 *
 * ## Por que só esta coluna, se são 45
 *
 * Medido em 22/08/2026: **45 das 60 chaves estrangeiras que apontam para `users` não têm índice
 * na origem**. Indexar as 45 seria mecânico — e seria custo especulativo. Um índice cobra em toda
 * escrita e em espaço, e a maioria dessas tabelas cresce por CADASTRO (`companies.owner_user_id`,
 * `people.owner_user_id`, `opportunities.owner_user_id`): milhares de linhas num tenant grande,
 * não milhões.
 *
 * `audit_log` é diferente por natureza e por evidência:
 *
 * - **Por natureza**, cresce por EVENTO: os triggers `audit_log_capture` gravam uma linha a cada
 *   `insert`/`update`/`delete` de dezenas de tabelas. Ela não acompanha o tamanho do cliente,
 *   acompanha o uso.
 * - **Por evidência**, já quebrou: em 21/08/2026 a tabela tinha **3.161.347 linhas**, e remover
 *   6.419 usuários em cascata fez o `DELETE` passar de **17 minutos sem terminar**. A FK sem
 *   índice obriga o Postgres a varrer a tabela inteira para cada usuário removido — custo
 *   quadrático. A limpeza só ficou viável em três fases, com `VACUUM FULL` no meio, e é por isso
 *   que `infra/data-cleanup/` existe com esse formato.
 *
 * Em 22/08 a tabela tem 399 linhas e o índice não muda nada. É essa a hora de criá-lo: enquanto
 * custa um instante e não há lock que atrapalhe ninguém.
 *
 * ## Para reavaliar as outras 44
 *
 * O critério é volume real, não contagem de FKs. A consulta que produz a lista ordenada está em
 * `packages/db/docs/2026-08-22-fks-sem-indice.md` — rode contra um tenant com uso prolongado e
 * indexe o que tiver subido de ordem de grandeza. Indexar por precaução as que crescem por
 * cadastro é pagar escrita para sempre por um problema que talvez nunca chegue.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create index audit_log_actor_user_id_idx on audit_log(actor_user_id) where actor_user_id is not null`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists audit_log_actor_user_id_idx`.execute(db);
}
