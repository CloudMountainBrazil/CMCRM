import { Module } from "@nestjs/common";
import { IdentityController } from "./identity.controller.js";
import { KeycloakJwtService } from "./infrastructure/keycloak-jwt.service.js";

/**
 * Fase 0: só autenticação (verificação de token real + fronteira de tenant). Organizations
 * completo, Users & Teams e Permissions entram na Fase 1 (doc 10 §3).
 */
@Module({
  controllers: [IdentityController],
  providers: [KeycloakJwtService],
  exports: [KeycloakJwtService],
})
export class IdentityModule {}
