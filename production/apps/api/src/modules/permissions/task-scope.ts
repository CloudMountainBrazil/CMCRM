import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import { resolveOpportunityViewer, type OpportunityViewerScope } from "./opportunity-scope.js";
import { isOwnRowsProfile } from "./row-scope.js";
import { pelaCarteiraAtual } from "./carteira-atual.js";

/**
 * Mesmo recorte de `TasksService.resolveScopeCondition`, para quem não pode injetar `TasksService`
 * (ele importa empresas, que importa a inteligência de conta: ciclo). A paridade entre os dois é
 * conferida em `crm-intel-alcance.spec.ts`. `null` = perfil vê a organização.
 */
async function recorteDeAutoria(trx: Transaction<Database>, viewer: OpportunityViewerScope) {
  if (viewer.role === "org_admin") return null;
  const own = isOwnRowsProfile(viewer);
  if (!own && viewer.profileSlug === "gestor-comercial") {
    const teams = await trx
      .selectFrom("teams")
      .select("id")
      .where("manager_user_id", "=", viewer.userId)
      .execute();
    if (teams.length === 0) return sql<boolean>`tasks.assignee_user_id = ${viewer.userId}`;
    const teamIds = sql.join(teams.map((t) => t.id));
    return sql<boolean>`(tasks.assignee_user_id = ${viewer.userId} or tasks.assignee_user_id in (select id from users where team_id in (${teamIds})))`;
  }
  if (!own && viewer.profileSlug !== "pre-vendas" && viewer.dataScope === "legacy") return null;
  return sql<boolean>`(tasks.assignee_user_id = ${viewer.userId} or tasks.created_by_user_id = ${viewer.userId})`;
}

export async function resolveTaskRowCondition(trx: Transaction<Database>, viewerEmail: string) {
  const viewer = await resolveOpportunityViewer(trx, viewerEmail);
  const autor = await recorteDeAutoria(trx, viewer);
  return autor && pelaCarteiraAtual(trx, viewer, "tasks", autor);
}
