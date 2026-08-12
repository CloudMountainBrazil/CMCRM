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
 * Fase 9 (doc 10 §3): "escalonamento acima do limite" precisa de um decisor real, não
 * qualquer usuário com permissão de escrita comercial (`BusinessWriteGuard` já cobre
 * criar/ler aprovações — decidir é mais restrito). Reaproveita o catálogo de perfis já
 * existente (migration 0003, doc 01 §13.2-13.6) em vez de inventar um papel novo: `gestor-
 * comercial` (perfil de negócio "gestor", único com autoridade de aprovar exceção comercial
 * no catálogo real) ou `org_admin` (role estrutural, superset). `executivo-comercial`/`pre-
 * vendas`/`visualizador` recebem 403 real — mesmo padrão de enforcement binário do
 * `OrgAdminGuard`/`BusinessWriteGuard`, sem recorte fino adicional sem caso de uso real.
 */
@Injectable()
export class ApprovalDeciderGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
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

    let canDecide: boolean;
    try {
      canDecide = await withTenant(this.db, tenantContext, async (trx) => {
        const user = await trx
          .selectFrom("users")
          .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
          .select(["users.role", "permission_profiles.slug as profileSlug"])
          .where("users.email", "=", email)
          .executeTakeFirst();
        if (!user) return false;
        if (user.role === "org_admin") return true;
        return user.profileSlug === "gestor-comercial";
      });
    } catch {
      // CMCRM-P3-007 (Fase 3, segurança — Médio): sem este try/catch, um erro de banco na
      // checagem escapava como exceção não tratada (nunca fail-open, mas vazava mensagem
      // crua do driver Postgres ao cliente) — mesmo padrão fail-closed já usado em
      // `OrgAdminGuard` desde a revisão de segurança pós-Fase-11, nunca propagado aos
      // outros 3 guards de permissão do catálogo. Nunca exercitado por teste automatizado
      // até esta fase (a Fase 2 só cobriu `OrgAdminGuard`).
      throw new ForbiddenException("não foi possível verificar permissão de decisão de aprovação");
    }

    if (!canDecide) {
      throw new ForbiddenException(
        "decisão de aprovação restrita ao Gestor Comercial ou ao Administrador da Organização",
      );
    }
    return true;
  }
}
