import { Kysely, sql } from "kysely";

/**
 * Fase 21 (doc 12 §3, Tema 8, Parte C) — rodapé real de jobs em execução. `job_runs` é dado da
 * INSTALAÇÃO inteira, não de um tenant (mesmo raciocínio de `platform_installation_status`,
 * migration 0014): `runSlaSweep`/`runImapPoll`/`runCalendarPoll` (`infra/temporal`) varrem
 * TODOS os tenants numa única execução via `withScheduler()` — não existe um "job desta
 * organização" real para essas 3 rotinas, então não faz sentido fingir `organization_id`.
 * Sem RLS, mesma disciplina de `platform_installation_status`. Progresso real: cada activity
 * insere UMA linha no início (`total_steps` = contagem real de itens a processar, conhecida
 * antes do loop) e faz UPDATE incremental de `completed_steps` a cada item processado —
 * nunca um percentual fabricado. Execuções concluídas ficam na tabela (não são apagadas) para
 * o rodapé mostrar "concluído" por alguns segundos antes de sumir — o filtro de "quão recente"
 * é responsabilidade da leitura (`JobsService`), não da escrita.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("job_runs")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    // 'sla_sweep' | 'imap_poll' | 'calendar_poll'.
    .addColumn("kind", "text", (c) => c.notNull())
    // 'em_execucao' | 'concluido' | 'falhou'.
    .addColumn("status", "text", (c) => c.notNull().defaultTo("em_execucao"))
    .addColumn("total_steps", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("completed_steps", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("detail", "text")
    .addColumn("started_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("finished_at", "timestamptz")
    .execute();

  await db.schema
    .createIndex("job_runs_kind_started_idx")
    .on("job_runs")
    .columns(["kind", "started_at"])
    .execute();
  await db.schema.createIndex("job_runs_status_idx").on("job_runs").columns(["status"]).execute();

  // Sem RLS (dado da instalação, não de tenant) — só `cmcrm_app` (mesmo role usado por
  // `apps/api` e pelo worker do Temporal, `APP_DATABASE_URL` compartilhado) precisa de acesso.
  await sql`grant select, insert, update on job_runs to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("job_runs").execute();
}
