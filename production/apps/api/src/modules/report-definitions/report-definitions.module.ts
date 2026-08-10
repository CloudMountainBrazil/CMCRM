import { Module } from "@nestjs/common";
import { AnalyticsModule } from "../analytics/analytics.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { ReportDefinitionsController } from "./report-definitions.controller.js";
import { ReportDefinitionsService } from "./report-definitions.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, AnalyticsModule, OpportunitiesModule],
  controllers: [ReportDefinitionsController],
  providers: [ReportDefinitionsService],
  exports: [ReportDefinitionsService],
})
export class ReportDefinitionsModule {}
