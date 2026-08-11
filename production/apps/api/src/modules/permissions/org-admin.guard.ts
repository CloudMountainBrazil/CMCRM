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
import type { CmcrmTokenClaims } from "../identity/infrastructure/keycloak-jwt.service.js";

/**
 * Fronteira de permissão REAL do backend (doc 10 §3, critério de validação da Fase 1:
 * "usuário sem permissão recebe 403 real do backend, não só esconder botão no frontend" —
 * doc 00 §5 regra 3). Escopo desta fase (doc 10 §6, decisão registrada): só a categoria
 * "Administração" tem enforcement binário aqui — `org_admin` (doc 01 §13.2) passa,
 * qualquer outro `role` (membro com um dos 4 perfis de negócio, §13.3-13.6) recebe 403.
 * O recorte fino de "Gestor Comercial: usuários e pipelines DA EQUIPE" (permissão
 * intermediária, não binária) fica para quando um módulo com dado de negócio real
 * dependente de equipe existir para testar contra (Fase 3+) — não fabricado aqui sem
 * caso de uso real para validar.
 *
 * Roda depois de `JwtAuthGuard` (precisa de `request.tenantContext` já setado) — por isso
 * sempre em `@UseGuards(JwtAuthGuard, OrgAdminGuard)`, nesta ordem.
 */
@Injectable()
export class OrgAdminGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<
        FastifyRequest & { tenantContext?: TenantContext; authClaims?: CmcrmTokenClaims }
      >();
    const tenantContext = request.tenantContext;
    if (!tenantContext) {
      throw new ForbiddenException("sessão sem tenant identificado");
    }

    // Achado real desta fase (doc 10 §6): `tenantContext.userId` é o `sub` do Keycloak —
    // um espaço de ID totalmente diferente do `users.id` gerado pelo Postgres
    // (`gen_random_uuid()`, migration 0002). Não existe FK entre os dois; o único vínculo
    // real hoje é o e-mail (mesmo padrão já usado por `IdentityController.getSession`,
    // Fase 0) — comparar por `id` aqui SEMPRE falha (bug real: até o próprio org_admin
    // levava 403 na própria organização antes deste fix).
    const email = request.authClaims?.email ?? request.authClaims?.preferred_username;
    if (!email) {
      throw new ForbiddenException("token sem e-mail identificável");
    }

    let isOrgAdmin: boolean;
    try {
      isOrgAdmin = await withTenant(this.db, tenantContext, async (trx) => {
        const user = await trx
          .selectFrom("users")
          .select(["role"])
          .where("email", "=", email)
          .executeTakeFirst();
        return user?.role === "org_admin";
      });
    } catch {
      // Achado Baixo da revisão de segurança pós-Fase-11: erro de banco na checagem em si
      // não deve virar 500 genérico nem, pior, permitir a ação por omissão — nega
      // explicitamente (fail-closed, mesmo padrão fail-safe-não-fail-open já usado em
      // approvals, Fase 9), sem vazar detalhe de infraestrutura ao cliente.
      throw new ForbiddenException("não foi possível verificar permissão de administrador");
    }

    if (!isOrgAdmin) {
      throw new ForbiddenException("ação restrita ao Administrador da Organização");
    }
    return true;
  }
}
