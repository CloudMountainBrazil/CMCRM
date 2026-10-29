import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PresalesModule } from "../presales/presales.module.js";
import { ValueTrailModule } from "../value-trail/value-trail.module.js";
import { OpportunitiesController } from "./opportunities.controller.js";
import { OpportunitiesService } from "./opportunities.service.js";
import { OpportunityEnrichmentSuggestionsController } from "./opportunity-enrichment-suggestions.controller.js";
import { OpportunityEnrichmentSuggestionsService } from "./opportunity-enrichment-suggestions.service.js";

@Module({
  // F7 do doc 16 (D27/D29): mover a oportunidade de etapa AVISA o PreSales. Não há ciclo —
  // `PresalesModule` não importa este —, e o sentido é o certo: quem sabe que a oportunidade
  // mudou é quem a move; quem sabe falar com o outro produto é o módulo `presales`.
  imports: [IdentityModule, PermissionsModule, ValueTrailModule, PresalesModule],
  controllers: [OpportunitiesController, OpportunityEnrichmentSuggestionsController],
  providers: [OpportunitiesService, OpportunityEnrichmentSuggestionsService],
  exports: [OpportunitiesService],
})
export class OpportunitiesModule {}
