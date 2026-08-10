import { Module } from "@nestjs/common";
import { CnpjEnrichmentModule } from "../cnpj-enrichment/cnpj-enrichment.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { CompaniesController } from "./companies.controller.js";
import { CompaniesService } from "./companies.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, CnpjEnrichmentModule],
  controllers: [CompaniesController],
  providers: [CompaniesService],
  exports: [CompaniesService],
})
export class CompaniesModule {}
