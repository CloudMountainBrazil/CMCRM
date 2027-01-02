import { sql, type Transaction } from "kysely";
import { isOwnRowsProfile } from "./carteira-atual.js";
import type { Database } from "./types.js";

/**
 * Quem VÊ uma oportunidade (CRM-B / CRM-E passo 0): a API recorta as telas por aqui e o worker
 * decide por aqui se um aviso pode citar o nome do negócio (LOTE25).
 */
export interface OpportunityViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

/** Retorna a condição SQL de escopo a aplicar num `.where()`, ou `null` se o perfil vê tudo. */
export async function resolveOpportunityScopeCondition(
  trx: Transaction<Database>,
  viewer: OpportunityViewerScope,
) {
  // CRM-B (dono, 06/12/2026): Executivo e Visualizador NÃO veem mais a organização — caem no
  // predicado de dono do fim da função (`isOwnRowsProfile`).
  if (viewer.role === "org_admin") {
    return null;
  }
  if (viewer.profileSlug === "gestor-comercial") {
    const managedTeams = await trx
      .selectFrom("teams")
      .select("id")
      .where("manager_user_id", "=", viewer.userId)
      .execute();
    const teamIds = managedTeams.map((t) => t.id);
    // CMCRM-F4 (QA F4, mesmo padrao do F4-001 em tasks.service.ts/8721a2bf):
    // manager_user_id nao implica team_id apontar de volta para a propria equipe
    // gerenciada, entao uma oportunidade atribuida DIRETAMENTE ao gestor (nao a um
    // subordinado) nunca batia no "in (select id from users where team_id in (...))"
    // abaixo.
    if (teamIds.length === 0) return sql<boolean>`opportunities.owner_user_id = ${viewer.userId}`;
    return sql<boolean>`(opportunities.owner_user_id = ${viewer.userId} or opportunities.owner_user_id in (select id from users where team_id in (${sql.join(teamIds)})))`;
  }
  if (viewer.profileSlug === "pre-vendas") {
    return sql<boolean>`(opportunities.owner_user_id = ${viewer.userId} or opportunities.presales_user_id = ${viewer.userId})`;
  }
  // `data_scope` legacy (perfil de antes da migration 0122) mantém a visão da organização;
  // `own`, e usuário sem perfil, só enxergam o que é seu (decisão do dono, 18/11/2026).
  if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
  return sql<boolean>`opportunities.owner_user_id = ${viewer.userId}`;
}
