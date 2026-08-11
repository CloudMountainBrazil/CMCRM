import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { IntegrationsController } from "./integrations.controller.js";
import { IntegrationsOAuthController } from "./integrations-oauth.controller.js";
import { IntegrationsWebhookController } from "./integrations-webhook.controller.js";
import { IntegrationsService } from "./integrations.service.js";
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
    IntegrationsService,
    IntegrationsTemporalClientService,
    CustomEmailIntegrationService,
    CalendarConnectionsService,
  ],
  exports: [IntegrationsService, CustomEmailIntegrationService, CalendarConnectionsService],
})
export class IntegrationsModule {}
