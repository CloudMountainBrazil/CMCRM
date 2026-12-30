import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { DocumentsController } from "./documents.controller.js";
import { DocumentsService } from "./documents.service.js";
import { OpportunityDraftsService } from "./opportunity-drafts.service.js";
import { DocumentDispatchService } from "./document-dispatch.js";
import { DocumentsTemporalClientService } from "./documents-temporal-client.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, CompaniesModule, OpportunitiesModule, LeadsModule],
  controllers: [DocumentsController],
  providers: [
    DocumentsService,
    OpportunityDraftsService,
    DocumentsTemporalClientService,
    DocumentDispatchService,
  ],
  exports: [DocumentsService],
})
export class DocumentsModule {}
