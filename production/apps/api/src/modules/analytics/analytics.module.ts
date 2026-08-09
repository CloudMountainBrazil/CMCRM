import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PipelinesModule } from "../pipelines/pipelines.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { UsersTeamsModule } from "../users-teams/users-teams.module.js";
import { AnalyticsController } from "./analytics.controller.js";
import { AnalyticsService } from "./analytics.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, OpportunitiesModule, LeadsModule, TasksModule, CompaniesModule, PeopleModule, UsersTeamsModule, PipelinesModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
