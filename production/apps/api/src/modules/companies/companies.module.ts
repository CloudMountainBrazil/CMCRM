import { Module } from "@nestjs/common";
import { AccountIntelligenceModule } from "../account-intelligence/account-intelligence.module.js";
import { CnpjEnrichmentModule } from "../cnpj-enrichment/cnpj-enrichment.module.js";
import { CustomFieldsModule } from "../custom-fields/custom-fields.module.js";
import { DedupModule } from "../dedup/dedup.module.js";
import { EnrichmentModule } from "../enrichment/enrichment.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { HealthSeriesService } from "../shared/health-series.service.js";
import { HeavyQuotaService } from "../shared/heavy-quota.service.js";
import { CompaniesController } from "./companies.controller.js";
import { CompaniesService } from "./companies.service.js";

/**
 * `AccountIntelligenceModule` (doc 12 §3 Fase 16) importa só módulos-folha (Pessoas/AiRuns) —
 * nenhum ciclo aqui. O mesmo vale para `EnrichmentModule` (Fase 4 do doc 14): ele importa
 * `PeopleModule` e **não** importa `CompaniesModule`, justamente para esta direção continuar
 * sendo a única. `CompaniesService` precisa dele para marcar como "editado à mão" os campos
 * que o formulário de empresa alterou e que também são campos enriquecidos.
 */
@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    CnpjEnrichmentModule,
    CustomFieldsModule,
    DedupModule,
    AccountIntelligenceModule,
    EnrichmentModule,
    OpportunitiesModule,
  ],
  controllers: [CompaniesController],
  providers: [HeavyQuotaService, HealthSeriesService, CompaniesService],
  exports: [CompaniesService],
})
export class CompaniesModule {}
