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
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../../db/db.module.js";
import { getCurrentTraceId } from "../../../observability/trace-propagation.js";
import { KeycloakJwtService, type CmcrmTokenClaims } from "./keycloak-jwt.service.js";

/**
 * Fronteira de tenant só a partir de um token verificado (ADR 0004 §4 item 2) — nunca de
 * parâmetro de URL, header não assinado ou corpo de requisição. Anexa `tenantContext` na
 * request para os controllers lerem via `@TenantCtx()` (ver tenant-context.decorator.ts).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    @Inject(KeycloakJwtService) private readonly keycloakJwt: KeycloakJwtService,
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
  ) {}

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
    const accessToken = header.slice("Bearer ".length);

    let claims: CmcrmTokenClaims;
    let organizationId: string;
    try {
      claims = await this.keycloakJwt.verify(accessToken);
      organizationId = this.keycloakJwt.extractOrganizationId(claims);
    } catch (error) {
      // Log real do motivo (nunca o token em si) — sem isso, todo 401 é indistinguível na
      // borda (expirado? assinatura inválida? issuer errado? sem org_id?), o que dificulta
      // diagnosticar problemas de configuração Keycloak↔API em produção.
      this.logger.warn(
        `token rejeitado: ${error instanceof Error ? error.message : String(error)}`,
      );
      // CMCRM-P3-006 (Fase 3, segurança — Médio): a mensagem real de `jose`/JWKS (antes
      // repassada ao cliente) funciona como oráculo de configuração para um chamador
      // anônimo (distingue issuer/audience/algoritmo/assinatura esperados) e, quando o
      // JWKS remoto falha, pode carregar a URL interna do Keycloak — nunca sai na
      // resposta, só no log acima (mesmo padrão já usado por `OrgAdminGuard`).
      throw new UnauthorizedException("token inválido");
    }

    // Fase 11 (doc 10 §3): resolve o `users.id` real (Postgres) por e-mail, mesmo padrão já
    // usado por `OrgAdminGuard`/`*.Service.resolveViewer()` — `claims.sub` (guardado em
    // `userId` abaixo, sem mudar seu significado existente) é um espaço de UUID diferente,
    // nunca uma FK válida para `users.id`. Roda sob `withTenant()` com o único campo que já se
    // tem (`organizationId`); RLS de `users` já filtra por tenant. Deliberadamente FORA do
    // try/catch de verificação de token acima (achado Médio da revisão de segurança pós-Fase-
    // 11: um `catch` único fazia qualquer erro de banco nesta resolução virar 401 com a
    // mensagem crua do driver Postgres vazada ao cliente e logada como "token rejeitado",
    // confundindo diagnóstico e derrubando login em massa por instabilidade pontual de banco).
    // Falha aqui (usuário não encontrado OU erro de infraestrutura) nunca derruba autenticação
    // — só deixa `actorUserId` indefinido (audit_log grava `actor_user_id` nulo nesse caso);
    // endpoints que exigem um usuário real continuam sendo o lugar certo de rejeitar isso.
    const email = claims.email ?? claims.preferred_username;
    let actorUserId: string | undefined;
    if (email) {
      let resolved: { id: string; status: string } | undefined;
      try {
        resolved = await withTenant(this.db, { organizationId }, async (trx) =>
          trx
            .selectFrom("users")
            .select(["id", "status"])
            .where("email", "=", email)
            .executeTakeFirst(),
        );
      } catch (error) {
        this.logger.error(
          `falha ao resolver actorUserId (organizationId=${organizationId}): ${error instanceof Error ? error.message : String(error)}`,
        );
        resolved = undefined;
      }

      // Fase 1 do doc 14 — bloqueio de login de usuário desligado. Desabilitar a conta no
      // Keycloak e derrubar as sessões (`disableAndLogoutUser`) impede LOGIN novo, mas um
      // access token JWT já emitido é auto-contido: continuaria sendo aceito aqui até
      // expirar. Esta checagem é a única que age no mesmo instante sobre um token já em
      // circulação — sem ela, "desativar usuário" seria uma promessa com minutos de atraso.
      //
      // Escopo deliberado: só nega quando a linha EXISTE e está em estado terminal. Token
      // sem linha correspondente em `users` e falha de infraestrutura continuam com o
      // comportamento estabelecido na Fase 11 (segue autenticado, `actorUserId` indefinido)
      // — mudar isso derrubaria autenticação em massa por instabilidade pontual de banco,
      // exatamente o achado Médio que motivou aquele desenho. O risco residual é coberto
      // pelos guards de capacidade, que são fail-closed (`permissions/capability.ts`).
      if (resolved && (resolved.status === "inativo" || resolved.status === "removido")) {
        this.logger.warn(
          `acesso negado a usuário ${resolved.status} (organizationId=${organizationId})`,
        );
        throw new UnauthorizedException(
          "acesso desativado — procure o administrador da organização",
        );
      }
      actorUserId = resolved?.id;
    }

    // Fase 6, item 4 (doc 10 §3): `request.id` já foi gerado pelo pino (`genReqId`,
    // `observability/logger.module.ts`) antes de o Fastify sequer invocar o pipeline do
    // Nest, e o span HTTP ativo do OTel (`observability/tracing.ts`) já existe antes de
    // Guards rodarem — os dois já estão disponíveis aqui, sem precisar de nenhum mecanismo
    // adicional de propagação. Propagados via `TenantContext` para toda a pilha que já
    // recebe esse objeto (`withTenant()` grava as GUCs correspondentes, migration 0014
    // correlaciona com `audit_log`; os `*-temporal-client.service.ts` anexam ao input do
    // workflow).
    request.tenantContext = {
      organizationId,
      userId: claims.sub,
      actorUserId,
      requestId: request.id,
      traceId: getCurrentTraceId(),
    };
    request.authClaims = claims;
    return true;
  }
}
