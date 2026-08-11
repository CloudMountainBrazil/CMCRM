import { Kysely } from "kysely";

/**
 * Fase 21 (doc 12 §3, Tema 8): novo `kind` em `sla_events` — `'fechamento_atrasado'`, gravado
 * pelo MESMO `runSlaSweep` (`infra/temporal/src/activities.ts`) que já grava `'reatribuicao'`/
 * `'alerta_sla'` (migration 0005). `days_since_last_contact` era NOT NULL porque as duas
 * regras originais sempre tinham esse número; a regra nova mede dias de ATRASO na data de
 * fechamento estimada (`opportunities.expected_close_date`), uma métrica diferente — em vez
 * de sobrecarregar a mesma coluna com dois significados, `days_since_last_contact` vira
 * opcional e `days_overdue` (novo, também opcional) é só preenchida por `'fechamento_atrasado'`.
 * Nenhuma coluna é removida — `down()` só é seguro se nenhuma linha `'fechamento_atrasado'`
 * tiver sido gravada ainda (mesma disciplina de "down não garante preservar dado" já usada em
 * outras migrations deste projeto, ex. `dropTable`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("sla_events")
    .alterColumn("days_since_last_contact", (col) => col.dropNotNull())
    .execute();
  await db.schema.alterTable("sla_events").addColumn("days_overdue", "integer").execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("sla_events").dropColumn("days_overdue").execute();
  await db.schema
    .alterTable("sla_events")
    .alterColumn("days_since_last_contact", (col) => col.setNotNull())
    .execute();
}
