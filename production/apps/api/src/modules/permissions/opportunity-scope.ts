import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import { isOwnRowsProfile } from "./row-scope.js";

/**
 * Recorte de visibilidade de OPORTUNIDADES — fonte única (CRM-B / CRM-E passo 0).
 *
 * Vivia dentro de `OpportunitiesService`; saiu para cá porque rotas de OUTROS módulos que leem por
 * id de oportunidade (PreSales, trilha de valor) não podem importar `OpportunitiesModule` (ele já
 * importa os dois: dependência circular) e, sem o recorte, deixavam o Executivo A ler e escrever na
 * oportunidade de B. O serviço de oportunidades delega para estas funções, sem cópia.
 */
export interface OpportunityViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

export async function resolveOpportunityViewer(
  trx: Transaction<Database>,
  email: string,
): Promise<OpportunityViewerScope> {
  const user = await trx
    .selectFrom("users")
    .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
    .select([
      "users.id",
      "users.role",
      "users.team_id as teamId",
      "permission_profiles.slug as profileSlug",
      "permission_profiles.data_scope as dataScope",
    ])
    .where("users.email", "=", email)
    .executeTakeFirst();
  if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
  return {
    userId: user.id,
    role: user.role,
    profileSlug: user.profileSlug ?? null,
    dataScope: user.dataScope ?? "own",
    teamId: user.teamId,
  };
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

/**
 * 404 (não 403) quando a oportunidade não existe, é de outra organização ou está fora do recorte
 * do viewer: não confirma a existência a quem não pode vê-la.
 */
export async function assertOpportunityVisible(
  trx: Transaction<Database>,
  viewerEmail: string,
  opportunityId: string,
): Promise<void> {
  const viewer = await resolveOpportunityViewer(trx, viewerEmail);
  let builder = trx
    .selectFrom("opportunities")
    .select("id")
    .where("id", "=", opportunityId)
    .where("deleted_at", "is", null);
  const condition = await resolveOpportunityScopeCondition(trx, viewer);
  if (condition) builder = builder.where(condition);
  const found = await builder.executeTakeFirst();
  if (!found) throw new NotFoundException("oportunidade não encontrada");
}
