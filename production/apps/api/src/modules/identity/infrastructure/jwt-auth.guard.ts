import { CanActivate, ExecutionContext, Inject, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { TenantContext } from "db";
import { KeycloakJwtService, type CmcrmTokenClaims } from "./keycloak-jwt.service.js";

/**
 * Fronteira de tenant só a partir de um token verificado (ADR 0004 §4 item 2) — nunca de
 * parâmetro de URL, header não assinado ou corpo de requisição. Anexa `tenantContext` na
 * request para os controllers lerem via `@TenantCtx()` (ver tenant-context.decorator.ts).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(@Inject(KeycloakJwtService) private readonly keycloakJwt: KeycloakJwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<FastifyRequest & { tenantContext?: TenantContext; authClaims?: CmcrmTokenClaims }>();
    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new UnauthorizedException("Authorization: Bearer <token> ausente");
    }
    const accessToken = header.slice("Bearer ".length);

    try {
      const claims = await this.keycloakJwt.verify(accessToken);
      const organizationId = this.keycloakJwt.extractOrganizationId(claims);
      request.tenantContext = { organizationId, userId: claims.sub };
      request.authClaims = claims;
      return true;
    } catch (error) {
      // Log real do motivo (nunca o token em si) — sem isso, todo 401 é indistinguível na
      // borda (expirado? assinatura inválida? issuer errado? sem org_id?), o que dificulta
      // diagnosticar problemas de configuração Keycloak↔API em produção.
      this.logger.warn(`token rejeitado: ${error instanceof Error ? error.message : String(error)}`);
      throw new UnauthorizedException(error instanceof Error ? error.message : "token inválido");
    }
  }
}
