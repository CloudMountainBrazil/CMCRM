import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database, TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { getCurrentTraceId } from "../../observability/trace-propagation.js";
import { AuthService } from "./auth.service.js";
import { contaDesativada } from "./conta-desativada.js";
import { SessionRevocationCache } from "./session-revocation-cache.service.js";
import { SessionTokenService } from "./session-token.service.js";
import type { CmcrmTokenClaims } from "./token-claims.js";

/**
 * F4 do doc 17 — o guard das DUAS rotas que precisam funcionar com a senha ainda pendente.
 *
 * `JwtAuthGuard` recusa toda requisição de quem precisa trocar a senha (`PASSWORD_CHANGE_REQUIRED`),
 * e essa recusa é o que faz a troca obrigatória ser obrigatória de verdade em vez de um aviso na
 * tela. Mas duas rotas ficariam inalcançáveis: a que TROCA a senha e a que diz quais são os
 * requisitos que ela precisa cumprir. Sem elas, quem cai na troca obrigatória fica trancado do
 * lado de fora com um formulário que não sabe o que pedir nem consegue submeter.
 *
 * Este guard é o `JwtAuthGuard` MENOS o gate de senha, e nada mais: mesma verificação de
 * assinatura, mesmo `org_id`, mesma checagem de `users.status`. Ele não é um caminho alternativo
 * de autenticação — é o mesmo caminho, com a última pergunta suspensa, e por isso vive em dois
 * lugares e não em `@UseGuards()` espalhado: `POST /auth/change-password` e
 * `GET /auth/password-policy`.
 *
 * Por que um guard e não um decorator de exceção lido pelo `JwtAuthGuard` via `Reflector`: um
 * decorator que DESLIGA uma verificação de segurança é uma coisa que se esquece ligada. Um guard
 * separado, usado em duas rotas nomeadas, aparece na leitura do controller.
 */
/**
 * CMCRM-040, ponto 2 (achado novo da revisão de segurança da trilha 1b, mesma classe do
 * `JwtAuthGuard`): este guard é "o `JwtAuthGuard` menos o gate de senha", mas a cópia foi feita
 * ANTES da correção de CMCRM-040 — nunca consultava `user_sessions`, então um token revogado
 * (logout, troca de senha) continuava entrando em `POST /auth/change-password` e
 * `GET /auth/password-policy` até expirar por conta própria. Mesma checagem do `JwtAuthGuard`,
 * mesmo `SessionRevocationCache` (singleton compartilhado, exportado por `AuthModule`) — nunca
 * duas fontes de verdade sobre revogação.
 */
@Injectable()
export class SessaoPendenteGuard implements CanActivate {
  private readonly logger = new Logger(SessaoPendenteGuard.name);

  constructor(
    @Inject(SessionTokenService) private readonly tokens: SessionTokenService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(SessionRevocationCache) private readonly revocationCache: SessionRevocationCache,
  ) {}

  private async sessaoRevogada(sid: string): Promise<boolean> {
    const emCache = this.revocationCache.estaRevogado(sid);
    if (emCache !== undefined) return emCache;

    let revogado: boolean;
    try {
      const linha = await this.db
        .selectFrom("user_sessions")
        .select(["revoked_at"])
        .where("id", "=", sid)
        .executeTakeFirst();
      revogado = !linha || linha.revoked_at !== null;
    } catch (error) {
      this.logger.error(
        `falha ao consultar revogação da sessão ${sid}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
    if (revogado) this.revocationCache.marcarRevogado(sid);
    else this.revocationCache.lembrarValido(sid);
    return revogado;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<
        FastifyRequest & { tenantContext?: TenantContext; authClaims?: CmcrmTokenClaims }
      >();
    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new UnauthorizedException("Authorization: Bearer <token> ausente");
    }

    let claims: CmcrmTokenClaims;
    let organizationId: string;
    try {
      claims = await this.tokens.verify(header.slice("Bearer ".length));
      organizationId = this.tokens.extractOrganizationId(claims);
    } catch (error) {
      // Motivo real só no log, nunca na resposta — a mensagem de `jose` distingue
      // issuer/audience/algoritmo/assinatura e funciona como oráculo de configuração para um
      // chamador anônimo (CMCRM-P3-006, mesma decisão de `JwtAuthGuard`).
      this.logger.warn(
        `token rejeitado: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new UnauthorizedException("token inválido");
    }

    const sid = typeof claims.sid === "string" ? claims.sid : undefined;
    if (sid && (await this.sessaoRevogada(sid))) {
      if (await this.auth.revogadaPorDesativacao(sid)) throw contaDesativada();
      throw new UnauthorizedException("sessão encerrada — faça login novamente");
    }

    const usuario = await this.auth.lerUsuario({ organizationId }, String(claims.sub));
    if (!usuario) throw new UnauthorizedException("sessão inválida");
    if (usuario.status === "inativo" || usuario.status === "removido") {
      throw contaDesativada();
    }

    request.tenantContext = {
      organizationId,
      userId: usuario.id,
      actorUserId: usuario.id,
      requestId: request.id,
      traceId: getCurrentTraceId(),
    };
    request.authClaims = claims;
    return true;
  }
}
