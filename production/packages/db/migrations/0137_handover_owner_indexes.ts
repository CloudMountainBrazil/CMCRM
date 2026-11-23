import { sql, type Kysely } from "kysely";

/**
 * F5 do CMIaM, F5-IDX-CRM (23/11/2026, decisão do dono) — índice na coluna do responsável dos 10
 * tipos de item de repasse que ainda não tinham um (expand puro: só `create index`, nada muda de
 * dado nem de contrato).
 *
 * R20 (`countHandoverItemsByTypeForUsers`) faz, para uma página de até 500 contas, um
 * `GROUP BY responsável ... WHERE responsável IN (ids)` por tipo (`DEFS` em
 * `users-teams/handover-items.ts`); R06/R09/R08 filtram `responsável = id`. A leitura roda com RLS
 * (`organization_id = current_org_id()`), então o predicado real é (organização, responsável): é a
 * ordem das colunas de cada índice. Nenhum desses tipos usa predicado extra (só
 * `presales_demand_cancellations`, que já tem `..._aprovador_idx`, e `tasks`/`communications`,
 * que já têm o seu, ficam de fora).
 *
 * Os índices parciais `*_sem_dono_idx` (`owner_user_id IS NULL`) não cobrem esta consulta.
 * `presales_demand_project_state.owner_crm_user_id` é `text` (sem FK): o índice é sobre o texto.
 */
const INDICES: ReadonlyArray<readonly [name: string, table: string, column: string]> = [
  ["companies_owner_idx", "companies", "owner_user_id"],
  ["people_owner_idx", "people", "owner_user_id"],
  ["opportunities_owner_idx", "opportunities", "owner_user_id"],
  ["opportunities_presales_idx", "opportunities", "presales_user_id"],
  ["leads_owner_idx", "leads", "owner_user_id"],
  ["teams_manager_idx", "teams", "manager_user_id"],
  ["proposals_responsible_idx", "proposals", "responsible_user_id"],
  ["economic_groups_responsible_idx", "economic_groups", "responsible_user_id"],
  [
    "presales_demand_project_state_owner_crm_idx",
    "presales_demand_project_state",
    "owner_crm_user_id",
  ],
  ["ai_analysis_schedules_created_by_idx", "ai_analysis_schedules", "created_by_user_id"],
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const [name, table, column] of INDICES) {
    await sql`create index if not exists ${sql.id(name)} on ${sql.table(table)} (organization_id, ${sql.id(column)})`.execute(
      db,
    );
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const [name] of INDICES) {
    await sql`drop index if exists ${sql.id(name)}`.execute(db);
  }
}
