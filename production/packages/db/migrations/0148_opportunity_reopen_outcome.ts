import { Kysely, sql } from "kysely";

/**
 * CRM-G3b (dono, 06/12/2026) — "oportunidade ganha ou perdida PODE voltar a aberta, limpando o
 * desfecho e REGISTRANDO NO HISTÓRICO". Desde o CRM-G3 a reabertura limpava
 * `opportunities.outcome_reason`, e o histórico de etapas só guardava from/to: o motivo da perda
 * sumia. Esta migration dá ao histórico onde guardar o desfecho que foi desfeito.
 *
 * ## Entrada -> processo -> saida
 * 1. `moveStage` reabre uma oportunidade `ganha`/`perdida` para uma etapa aberta.
 * 2. Na MESMA linha de `opportunity_stage_history` (quem reabriu = `changed_by_user_id`, quando =
 *    `changed_at`) grava `reopened_from_status` (ganha|perdida) e `reopened_from_outcome_reason`.
 * 3. A aba Histórico da oportunidade lê essas linhas por `GET /opportunities/:id/reopenings`.
 *
 * Só colunas NULAS: nenhuma linha antiga muda e não há backfill (a reabertura anterior ao G3b
 * não tem o motivo, que já tinha sido apagado). Linha comum de movimentação fica com as duas nulas.
 *
 * ## Reversao
 * `down()` remove as colunas e o check; o desfecho guardado se perde, o histórico de etapas fica.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table opportunity_stage_history
    add column reopened_from_status text null,
    add column reopened_from_outcome_reason text null,
    add constraint opportunity_stage_history_reopened_from_status_chk
      check (reopened_from_status is null or reopened_from_status in ('ganha', 'perdida'))`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table opportunity_stage_history
    drop constraint opportunity_stage_history_reopened_from_status_chk,
    drop column reopened_from_outcome_reason,
    drop column reopened_from_status`.execute(db);
}
