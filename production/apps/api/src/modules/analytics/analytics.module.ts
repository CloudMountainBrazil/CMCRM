import { Module } from "@nestjs/common";
import { CommunicationsModule } from "../communications/communications.module.js";
import { CompaniesModule } from "../companies/companies.module.js";
import { CustomFieldsModule } from "../custom-fields/custom-fields.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { MeetingsModule } from "../meetings/meetings.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PipelinesModule } from "../pipelines/pipelines.module.js";
import { SalesTargetsModule } from "../sales-targets/sales-targets.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { UsersTeamsModule } from "../users-teams/users-teams.module.js";
import { HealthSeriesService } from "../shared/health-series.service.js";
import { AnalyticsController } from "./analytics.controller.js";
import { AnalyticsService } from "./analytics.service.js";

@Module({
  imports: [
    IdentityModule,
    PermissionsModule,
    OpportunitiesModule,
    LeadsModule,
    TasksModule,
    CompaniesModule,
    PeopleModule,
    UsersTeamsModule,
    PipelinesModule,
    MeetingsModule,
    CommunicationsModule,
    SalesTargetsModule,
    CustomFieldsModule,
  ],
  controllers: [AnalyticsController],
  providers: [HealthSeriesService, AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
