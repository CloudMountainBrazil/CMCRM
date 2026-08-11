import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/**
 * Fronteira de permissão de `sales_targets` (doc 12 §3 Fase 18, Grupo 2 "Metas e
 * forecast") — decisão real tomada com o proprietário do produto ao iniciar esta fase:
 * só `org_admin`/`executivo-comercial` cadastram/editam/removem metas de vendas (top-down);
 * `gestor-comercial` só visualiza as metas do próprio time (recorte aplicado dentro de
 * `SalesTargetsService.resolveScopeCondition`, não aqui — este guard é binário, mesmo
 * padrão de `OrgAdminGuard`).
 */
@Injectable()
export class SalesTargetWriteGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<
        FastifyRequest & {
          tenantContext?: TenantContext;
          authClaims?: { email?: string; preferred_username?: string };
        }
      >();
    const tenantContext = request.tenantContext;
    if (!tenantContext) {
      throw new ForbiddenException("sessão sem tenant identificado");
    }
    const email = request.authClaims?.email ?? request.authClaims?.preferred_username;
    if (!email) {
      throw new ForbiddenException("token sem e-mail identificável");
    }

    let canManage: boolean;
    try {
      canManage = await withTenant(this.db, tenantContext, async (trx) => {
        const user = await trx
          .selectFrom("users")
          .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
          .select(["users.role", "permission_profiles.slug as profileSlug"])
          .where("users.email", "=", email)
          .executeTakeFirst();
        if (!user) return false;
        return user.role === "org_admin" || user.profileSlug === "executivo-comercial";
      });
    } catch {
      // Fail-closed em erro de checagem, mesmo padrão de `OrgAdminGuard`.
      throw new ForbiddenException("não foi possível verificar permissão de cadastro de metas");
    }

    if (!canManage) {
      throw new ForbiddenException(
        "cadastro de metas de vendas restrito a Administrador/Executivo Comercial",
      );
    }
    return true;
  }
}
