import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { IntegrationsController } from "./integrations.controller.js";
import { IntegrationsOAuthController } from "./integrations-oauth.controller.js";
import { IntegrationsWebhookController } from "./integrations-webhook.controller.js";
import { IntegrationsService } from "./integrations.service.js";
import { IntegrationCatalogService } from "./integration-catalog.service.js";
import { IntegrationsTemporalClientService } from "./integrations-temporal-client.service.js";
import { CustomEmailIntegrationController } from "./custom-email/custom-email-integration.controller.js";
import { CustomEmailIntegrationService } from "./custom-email/custom-email-integration.service.js";
import { CalendarConnectionsController } from "./calendar-connections/calendar-connections.controller.js";
import { CalendarConnectionsService } from "./calendar-connections/calendar-connections.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [
    IntegrationsController,
    IntegrationsOAuthController,
    IntegrationsWebhookController,
    CustomEmailIntegrationController,
    CalendarConnectionsController,
  ],
  providers: [
    // Fase 3 (doc 14 §2, D04) — catálogo extensível de integrações e gates de navegação.
    IntegrationCatalogService,
    IntegrationsService,
    IntegrationsTemporalClientService,
    CustomEmailIntegrationService,
    CalendarConnectionsService,
  ],
  exports: [
    IntegrationCatalogService,
    IntegrationsService,
    CustomEmailIntegrationService,
    CalendarConnectionsService,
  ],
})
export class IntegrationsModule {}
