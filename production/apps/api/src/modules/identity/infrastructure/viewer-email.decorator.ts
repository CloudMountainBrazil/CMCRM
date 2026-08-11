import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { FastifyRequest } from "fastify";

/**
 * Fase 3 (doc 10 §3): primeiro recorte de visibilidade por perfil (Gestor Comercial: só a
 * própria equipe; Pré-vendas: só vinculadas — doc 01 §13.3/§13.5, adiado desde a Fase 1
 * achado 8 / Fase 2 achado "recorte fino" por falta de dado real para escopar contra). Mesma
 * fonte de identidade que `BusinessWriteGuard` já usa (`request.authClaims.email` —
 * `tenantContext.userId` é o `sub` do Keycloak, espaço de UUID diferente de `users.id`,
 * achado 1.2 item 4) — extraído aqui como decorator para não duplicar a leitura de request
 * em cada controller que precisar resolver "quem está perguntando".
 */
export const ViewerEmail = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const request = ctx
    .switchToHttp()
    .getRequest<
      FastifyRequest & { authClaims?: { email?: string; preferred_username?: string } }
    >();
  const email = request.authClaims?.email ?? request.authClaims?.preferred_username;
  if (!email) {
    throw new Error(
      "authClaims.email ausente na request — JwtAuthGuard não rodou antes deste handler?",
    );
  }
  return email;
});
