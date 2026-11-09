import { Kysely, sql } from "kysely";

/**
 * U-CRMB-22 onda 3 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Abre o `check` fechado de
 * propósito da migration 0113 — `enviar_email`/`chamar_webhook` entram pelas DUAS ações
 * externas desta onda, nunca pela aplicação confiando sozinha num valor que o banco ainda
 * rejeitaria (mesmo padrão incremental de `0103_opportunity_origin_closed_list`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table automation_rules drop constraint automation_rules_action_type_ck`.execute(
    db,
  );
  await sql`
    alter table automation_rules add constraint automation_rules_action_type_ck
    check (action_type in ('criar_tarefa', 'notificar', 'preencher_campo', 'enviar_email', 'chamar_webhook'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table automation_rules drop constraint automation_rules_action_type_ck`.execute(
    db,
  );
  await sql`
    alter table automation_rules add constraint automation_rules_action_type_ck
    check (action_type in ('criar_tarefa', 'notificar', 'preencher_campo'))
  `.execute(db);
}
