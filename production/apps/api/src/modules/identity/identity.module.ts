import { Module } from "@nestjs/common";
import { IdentityController } from "./identity.controller.js";
import { KeycloakAdminService } from "./infrastructure/keycloak-admin.service.js";
import { KeycloakJwtService } from "./infrastructure/keycloak-jwt.service.js";

/**
 * Fase 1 (doc 10 §3): identity completo — autenticação (Fase 0, `KeycloakJwtService`) +
 * `KeycloakAdminService`, usado por organizations (bootstrap de tenant) e users-teams
 * (convite real de usuário) para criar organization/usuário reais no Keycloak.
 */
@Module({
  controllers: [IdentityController],
  providers: [KeycloakJwtService, KeycloakAdminService],
  exports: [KeycloakJwtService, KeycloakAdminService],
})
export class IdentityModule {}
