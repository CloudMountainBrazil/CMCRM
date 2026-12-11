import { Module } from "@nestjs/common";
import { DedupModule } from "../dedup/dedup.module.js";
import { AuditEventModule } from "../audit/audit-event.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { HealthSeriesService } from "../shared/health-series.service.js";
import { PeopleController } from "./people.controller.js";
import { PeopleService } from "./people.service.js";

@Module({
  imports: [AuditEventModule, DedupModule, IdentityModule, OpportunitiesModule, PermissionsModule],
  controllers: [PeopleController],
  providers: [HealthSeriesService, PeopleService],
  exports: [PeopleService],
})
export class PeopleModule {}
