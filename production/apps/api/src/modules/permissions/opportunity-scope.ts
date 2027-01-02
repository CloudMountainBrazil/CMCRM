import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { Transaction } from "kysely";
import { resolveOpportunityScopeCondition, type Database, type OpportunityViewerScope } from "db";

export { resolveOpportunityScopeCondition, type OpportunityViewerScope };

/**
 * Recorte de visibilidade de OPORTUNIDADES — fonte única (CRM-B / CRM-E passo 0).
 *
 * Vivia dentro de `OpportunitiesService`; saiu para cá porque rotas de OUTROS módulos que leem por
 * id de oportunidade (PreSales, trilha de valor) não podem importar `OpportunitiesModule` (ele já
 * importa os dois: dependência circular) e, sem o recorte, deixavam o Executivo A ler e escrever na
 * oportunidade de B. O serviço de oportunidades delega para estas funções, sem cópia.
 */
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
