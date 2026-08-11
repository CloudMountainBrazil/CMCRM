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
 * Segunda fronteira de permissão real do backend (a primeira é `OrgAdminGuard`, restrita a
 * Administração). Escopo desta fase (doc 10 §3, Fase 2 — Companies & People): o catálogo de
 * perfis (doc 01 §13.3-13.6) distingue, para a categoria "Empresas e Pessoas", write real
 * ("Ver, criar, editar" nos 3 perfis de negócio) de só-leitura ("Somente leitura",
 * Visualizador). O recorte fino "Gestor Comercial: só a própria equipe" / "Pré-vendas: só
 * vinculadas" (doc 01 §13.4/§13.5) fica para quando `leads`/`opportunities` (Fase 3+)
 * existirem para escopar contra — mesmo adiamento já registrado no achado 8 da Fase 1 (doc
 * 10 §6 v1.2) para `OrgAdminGuard`, agora reaplicado aqui: enforcement binário
 * (escreve/não-escreve), não fabricar escopo de equipe/vínculo sem dado real para testar.
 *
 * `org_admin` sempre passa (não tem `permission_profile_id`, é o papel estrutural do doc 01
 * §13.2, superset dos 4 perfis de negócio). Roda depois de `JwtAuthGuard` — mesma ordem de
 * `OrgAdminGuard`.
 */
@Injectable()
export class BusinessWriteGuard implements CanActivate {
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

    const canWrite = await withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.role", "permission_profiles.slug as profileSlug"])
        .where("users.email", "=", email)
        .executeTakeFirst();
      if (!user) return false;
      if (user.role === "org_admin") return true;
      return user.profileSlug !== "visualizador";
    });

    if (!canWrite) {
      throw new ForbiddenException(
        "perfil de acesso sem permissão de escrita em Empresas e Pessoas",
      );
    }
    return true;
  }
}
