import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CreateSalesTargetDto } from "./dto/create-sales-target.dto.js";

interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  teamId: string | null;
}

const DETAIL_COLUMNS = [
  "sales_targets.id",
  "sales_targets.user_id as userId",
  "target_user.name as userName",
  "sales_targets.team_id as teamId",
  "target_team.name as teamName",
  "sales_targets.period_start as periodStart",
  "sales_targets.period_end as periodEnd",
  "sales_targets.amount",
  "sales_targets.currency",
  "sales_targets.created_by_user_id as createdByUserId",
  "sales_targets.created_at as createdAt",
] as const;

/**
 * Dona de `sales_targets` (doc 12 §3 Fase 18, Grupo 2 "Metas e forecast") — conceito de
 * meta de vendas (quota) criado do zero, nenhuma tabela suportava isso antes desta fase.
 * Decisões reais tomadas com o proprietário do produto ao iniciar (mesma disciplina
 * "escopo a dimensionar" já usada em outras fases do plano): alvo é vendedor OU equipe,
 * nunca os dois na mesma meta (constraint no banco, migration 0025); período livre (data
 * início/fim escolhida por quem cadastra, não um enum fixo mensal/trimestral); só
 * `org_admin`/`executivo-comercial` cadastram (`SalesTargetWriteGuard`, mesmo padrão de
 * perfis "veem tudo" já usado em `OpportunitiesService`) — `gestor-comercial` só visualiza
 * as metas do próprio time (equipe gerenciada + membros individuais), vendedor comum só a
 * própria meta individual.
 */
@Injectable()
export class SalesTargetsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async resolveViewer(trx: Transaction<Database>, email: string): Promise<ViewerScope> {
    const user = await trx
      .selectFrom("users")
      .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
      .select([
        "users.id",
        "users.role",
        "users.team_id as teamId",
        "permission_profiles.slug as profileSlug",
      ])
      .where("users.email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return {
      userId: user.id,
      role: user.role,
      profileSlug: user.profileSlug ?? null,
      teamId: user.teamId,
    };
  }

  private canManage(viewer: ViewerScope): boolean {
    return viewer.role === "org_admin" || viewer.profileSlug === "executivo-comercial";
  }

  /** `null` = vê todas as metas; `sql<boolean>` = condição de escopo a aplicar num `.where()`. */
  private async resolveScopeCondition(trx: Transaction<Database>, viewer: ViewerScope) {
    if (
      viewer.role === "org_admin" ||
      viewer.profileSlug === "executivo-comercial" ||
      viewer.profileSlug === "visualizador"
    ) {
      return null;
    }
    if (viewer.profileSlug === "gestor-comercial") {
      const managedTeams = await trx
        .selectFrom("teams")
        .select("id")
        .where("manager_user_id", "=", viewer.userId)
        .execute();
      const teamIds = managedTeams.map((t) => t.id);
      const memberIds = teamIds.length
        ? (
            await trx.selectFrom("users").select("id").where("team_id", "in", teamIds).execute()
          ).map((u) => u.id)
        : [];
      if (teamIds.length === 0 && memberIds.length === 0) return sql<boolean>`false`;
      const teamCond = teamIds.length
        ? sql<boolean>`sales_targets.team_id in (${sql.join(teamIds)})`
        : sql<boolean>`false`;
      const userCond = memberIds.length
        ? sql<boolean>`sales_targets.user_id in (${sql.join(memberIds)})`
        : sql<boolean>`false`;
      return sql<boolean>`(${teamCond}) or (${userCond})`;
    }
    return sql<boolean>`sales_targets.user_id = ${viewer.userId}`;
  }

  async list(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = trx
        .selectFrom("sales_targets")
        .leftJoin("users as target_user", "target_user.id", "sales_targets.user_id")
        .leftJoin("teams as target_team", "target_team.id", "sales_targets.team_id")
        .select(DETAIL_COLUMNS);

      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);

      return builder.orderBy("sales_targets.period_start", "desc").execute();
    });
  }

  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateSalesTargetDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      if (!this.canManage(viewer))
        throw new ForbiddenException("perfil sem permissão para cadastrar metas de vendas");

      if ((dto.userId && dto.teamId) || (!dto.userId && !dto.teamId)) {
        throw new BadRequestException("informe exatamente um alvo: vendedor OU equipe");
      }
      if (dto.periodEnd < dto.periodStart) {
        throw new BadRequestException("período inválido: data final anterior à inicial");
      }
      if (dto.userId) {
        const exists = await trx
          .selectFrom("users")
          .select("id")
          .where("id", "=", dto.userId)
          .executeTakeFirst();
        if (!exists) throw new BadRequestException("vendedor informado não pertence à organização");
      }
      if (dto.teamId) {
        const exists = await trx
          .selectFrom("teams")
          .select("id")
          .where("id", "=", dto.teamId)
          .executeTakeFirst();
        if (!exists) throw new BadRequestException("equipe informada não pertence à organização");
      }

      const inserted = await trx
        .insertInto("sales_targets")
        .values({
          organization_id: tenantContext.organizationId,
          user_id: dto.userId ?? null,
          team_id: dto.teamId ?? null,
          period_start: dto.periodStart,
          period_end: dto.periodEnd,
          amount: dto.amount,
          currency: dto.currency ?? "BRL",
          created_by_user_id: viewer.userId,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      return trx
        .selectFrom("sales_targets")
        .leftJoin("users as target_user", "target_user.id", "sales_targets.user_id")
        .leftJoin("teams as target_team", "target_team.id", "sales_targets.team_id")
        .select(DETAIL_COLUMNS)
        .where("sales_targets.id", "=", inserted.id)
        .executeTakeFirstOrThrow();
    });
  }

  async remove(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      if (!this.canManage(viewer))
        throw new ForbiddenException("perfil sem permissão para remover metas de vendas");
      const deleted = await trx
        .deleteFrom("sales_targets")
        .where("id", "=", id)
        .returning(["id"])
        .executeTakeFirst();
      if (!deleted) throw new NotFoundException("meta não encontrada");
    });
  }
}
