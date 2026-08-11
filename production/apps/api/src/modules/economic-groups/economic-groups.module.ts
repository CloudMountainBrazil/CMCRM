import { Module } from "@nestjs/common";
import { ActivitiesModule } from "../activities/activities.module.js";
import { CompaniesModule } from "../companies/companies.module.js";
import { DocumentsModule } from "../documents/documents.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { UsersTeamsModule } from "../users-teams/users-teams.module.js";
import { EconomicGroupsController } from "./economic-groups.controller.js";
import { EconomicGroupsService } from "./economic-groups.service.js";

@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    CompaniesModule,
    PeopleModule,
    OpportunitiesModule,
    ActivitiesModule,
    DocumentsModule,
    UsersTeamsModule,
  ],
  controllers: [EconomicGroupsController],
  providers: [EconomicGroupsService],
  exports: [EconomicGroupsService],
})
export class EconomicGroupsModule {}
