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
 * Fase 10 (doc 10 §3): terceira fronteira de permissão real do backend, ao lado de
 * `OrgAdminGuard`/`BusinessWriteGuard` — governança de IA (trace de execuções, aprovar/
 * rejeitar sugestão, ver conhecimento/memória/autonomia). Reaproveita exatamente o mesmo
 * catálogo de perfis que já decide desconto acima do limite na Fase 9
 * (`ApprovalDeciderGuard`): `org_admin` ou `gestor-comercial` — doc 10 prompt desta fase pede
 * explicitamente para reaproveitar esse catálogo em vez de inventar papel novo, a menos que o
 * doc 01 §13.7 decidisse diferente (revisado, não decide). Duplicado deliberadamente do corpo
 * de `ApprovalDeciderGuard` em vez de importado de `approvals` (mesma disciplina de "3 linhas
 * simples > abstração prematura" já usada em `approvals.service.ts`) — evita `ai-knowledge`/
 * `ai-memory`/`ai-runs` precisarem importar `ApprovalsModule` só por causa de um guard.
 * Escrita de configuração (habilitar/desabilitar agente, orçamento, autonomia, BYO key)
 * continua restrita a `OrgAdminGuard` (mesmo padrão de `commercial-rules`, Fase 9) — este
 * guard cobre só as rotas de LEITURA/governança compartilhadas com o Gestor Comercial.
 */
@Injectable()
export class AiGovernanceGuard implements CanActivate {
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

    let canView: boolean;
    try {
      canView = await withTenant(this.db, tenantContext, async (trx) => {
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
      throw new ForbiddenException("não foi possível verificar permissão de governança de IA");
    }

    if (!canView) {
      throw new ForbiddenException(
        "governança de IA restrita ao Gestor Comercial ou ao Administrador da Organização",
      );
    }
    return true;
  }
}
