import { Module } from "@nestjs/common";
import { CnpjEnrichmentModule } from "../cnpj-enrichment/cnpj-enrichment.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PipelinesModule } from "../pipelines/pipelines.module.js";
import { UsersTeamsModule } from "../users-teams/users-teams.module.js";
import { OrganizationsController } from "./organizations.controller.js";
import { OrganizationsService } from "./organizations.service.js";

@Module({
  imports: [
    IdentityModule,
    UsersTeamsModule,
    PipelinesModule,
    PermissionsModule,
    CnpjEnrichmentModule,
  ],
  controllers: [OrganizationsController],
  providers: [OrganizationsService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
