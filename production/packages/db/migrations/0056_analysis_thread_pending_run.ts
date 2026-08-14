import { Kysely, sql } from "kysely";

/**
 * Fase 6 do doc 14 — **correção de dois achados ALTOS da revisão de segurança da própria fase**.
 *
 * `ai_analysis_threads.pending_ai_run_id` guarda QUAL execução esta conversa está esperando.
 * Sem essa coluna, a consolidação do turno do assistente varria `ai_runs` por `agent_key` e
 * colava na conversa a primeira execução não consolidada da organização — na prática, a
 * resposta paga de OUTRO usuário aparecia dentro da sua conversa (reproduzido ao vivo pela
 * revisão). Correlacionar por id é o que torna a consolidação correta, não só idempotente.
 *
 * ⚠ Coluna nullable de propósito: `null` = a conversa não está esperando nada. É o estado
 * normal entre turnos, e é para ele que a consolidação volta ao gravar a resposta.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("ai_analysis_threads")
    .addColumn("pending_ai_run_id", "uuid", (c) => c.references("ai_runs.id").onDelete("set null"))
    .execute();
  await sql`create index ai_analysis_threads_pending_run_idx on ai_analysis_threads (pending_ai_run_id) where pending_ai_run_id is not null`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists ai_analysis_threads_pending_run_idx`.execute(db);
  await db.schema.alterTable("ai_analysis_threads").dropColumn("pending_ai_run_id").execute();
}
