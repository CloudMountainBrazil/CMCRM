import { sql, type Kysely } from "kysely";

/**
 * CMCRM-008 (QA E2E 08/11/2026): `ai_runs` (migration 0012) nasce 'em_execucao' e só fecha
 * quando o worker do Temporal conclui e escreve de volta — morte do worker no meio deixa a
 * linha presa para sempre, sem nenhuma varredura reconciliando contra o status real do
 * workflow (achado: 2 execuções reais de `inteligencia-conta` presas desde 24/09/2026).
 *
 * `expireStuckAiRunsActivity` (`infra/temporal/src/activities.ts`) precisa descobrir QUAIS
 * linhas estão presas, em QUALQUER organização, antes de entrar em cada uma — mesmo motivo de
 * `organizations_select_scheduler` (migration 0005), só que em `ai_runs`, que nunca teve
 * policy de scheduler porque nada cross-tenant precisava dela até agora.
 *
 * Revisão consciente do risco (mesmo critério do CMCRM-P3-005,
 * `apps/api/test/unit/with-scheduler-allowlist.spec.ts`): esta policy libera SELECT
 * cross-tenant em `ai_runs` para a conexão marcada `app.is_scheduler`. A varredura só lê
 * `id`/`organization_id` nesse trecho (nunca `prompt`/`output`/`input_snapshot`/
 * `error_message`) — o fechamento real da linha acontece depois, dentro de `finishAiRun()`
 * (`withTenant()`, já com a organização certa), que é o mesmo molde que
 * `finishAiRunOnWorkflowFailureActivity` já usa.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create policy ai_runs_select_scheduler on ai_runs for select
    using (current_setting('app.is_scheduler', true) = 'true')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists ai_runs_select_scheduler on ai_runs`.execute(db);
}
