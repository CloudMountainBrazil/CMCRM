import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { IntegrationsModule } from "../integrations/integrations.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { CommunicationsWebhookController } from "./communications-webhook.controller.js";
import { CommunicationsController } from "./communications.controller.js";
import { CommunicationsService } from "./communications.service.js";
import { WhatsappTemporalClientService } from "./whatsapp/temporal-client.service.js";

@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    CompaniesModule,
    OpportunitiesModule,
    PeopleModule,
    IntegrationsModule,
  ],
  controllers: [CommunicationsController, CommunicationsWebhookController],
  providers: [CommunicationsService, WhatsappTemporalClientService],
  exports: [CommunicationsService],
})
export class CommunicationsModule {}
