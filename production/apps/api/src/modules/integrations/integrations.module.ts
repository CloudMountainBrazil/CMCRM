import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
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
import { ReadAiWebhookController } from "./readai/read-ai-webhook.controller.js";
import { ReadAiController } from "./readai/read-ai.controller.js";
import { ReadAiService } from "./readai/read-ai.service.js";
import { ReadAiTemporalClientService } from "./readai/read-ai-temporal-client.service.js";

/**
 * Fase 7 do doc 14 — `CompaniesModule`/`OpportunitiesModule` importados aqui SÓ para o
 * `ReadAiService` validar posse real de empresa/oportunidade no match manual (mesmo padrão de
 * `assertCompanyRef`/`assertOpportunityRef` de `tasks.service.ts`). Os dois são módulos-folha
 * (não importam `IntegrationsModule` de volta) — mesma direção de dependência já usada por
 * `ai-agents`/`tasks`/`meetings`, nenhum ciclo novo.
 */
@Module({
  imports: [IdentityModule, PermissionsModule, CompaniesModule, OpportunitiesModule],
  controllers: [
    IntegrationsController,
    IntegrationsOAuthController,
    IntegrationsWebhookController,
    CustomEmailIntegrationController,
    CalendarConnectionsController,
    ReadAiWebhookController,
    ReadAiController,
  ],
  providers: [
    // Fase 3 (doc 14 §2, D04) — catálogo extensível de integrações e gates de navegação.
    IntegrationCatalogService,
    IntegrationsService,
    IntegrationsTemporalClientService,
    CustomEmailIntegrationService,
    CalendarConnectionsService,
    ReadAiService,
    ReadAiTemporalClientService,
  ],
  exports: [
    IntegrationCatalogService,
    IntegrationsService,
    CustomEmailIntegrationService,
    CalendarConnectionsService,
  ],
})
export class IntegrationsModule {}
