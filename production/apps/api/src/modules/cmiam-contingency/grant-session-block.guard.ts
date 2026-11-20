import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CmcrmTokenClaims } from "../auth/token-claims.js";
import { AUTH_METHOD_GRANT } from "./contingency-grants.js";

/**
 * F4 do CMIaM, SEC-2 achado 1 — a sessão de LIBERAÇÃO TEMPORÁRIA (`user_sessions.auth_method =
 * 'cmiam_grant'`, doc 02 §9) tem poder reduzido: "não gerencia usuários, não altera a integração e
 * não emite liberação". O alvo administrador de um `mfa_waiver` entra com `role = org_admin`, então
 * `OrgAdminGuard` sozinho lhe daria a hora inteira de administrador pleno.
 *
 * Vai DEPOIS de `JwtAuthGuard` e `OrgAdminGuard` (quem não é administrador recebe o 403 de sempre)
 * e ANTES de `ManagedModeBlockGuard`, nas rotas de usuário, equipe, perfil de permissão e e-mail
 * mestre. As rotas de liberação (`grants` e `approve`) têm a mesma recusa em `ContingencyGrants`
 * (`GRANT_SESSION_CANNOT_GRANT`); não há rota de sessão que edite a ligação com o CMIaM (ela é
 * administrada por comando e pela API de máquina, que não passa por sessão).
 *
 * Só `cmiam_grant` é cortada: a sessão de contingência da F3 (`cmiam_contingency`) e a sessão comum
 * seguem exatamente como eram. FALHA FECHADO: com `sid` e sem conseguir ler a sessão (erro de banco, linha
 * inexistente), a rota é negada — nunca se presume que a sessão não é de liberação.
 */
@Injectable()
export class GrantSessionBlockGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<FastifyRequest & { authClaims?: CmcrmTokenClaims }>();
    const sid = request.authClaims?.sid;
    // Token sem `sid` não se liga a nenhuma linha de `user_sessions`, logo não nasceu de liberação
    // (`AuthService` sempre emite com `sid`; `JwtAuthGuard` trata a ausência da mesma forma).
    if (typeof sid !== "string") return true;

    let metodo: string | null | undefined;
    try {
      // `user_sessions` não tem RLS (mesmo motivo de `JwtAuthGuard.sessaoRevogada`).
      const linha = await this.db
        .selectFrom("user_sessions")
        .select("auth_method")
        .where("id", "=", sid)
        .executeTakeFirst();
      metodo = linha?.auth_method;
      if (!linha) throw new ForbiddenException("sessão inválida");
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new HttpException(
        {
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          code: "SESSION_STATE_UNAVAILABLE",
          message: "não foi possível verificar o tipo da sessão",
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (metodo === AUTH_METHOD_GRANT) {
      throw new HttpException(
        {
          statusCode: HttpStatus.FORBIDDEN,
          error: "GRANT_SESSION_RESTRICTED",
          message:
            "GRANT_SESSION_RESTRICTED: a sessão de liberação temporária não gerencia usuários, equipes, perfis nem e-mail mestre",
        },
        HttpStatus.FORBIDDEN,
      );
    }
    return true;
  }
}
