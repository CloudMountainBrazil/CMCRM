import { Module } from "@nestjs/common";
import { CompaniesModule } from "../companies/companies.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { MeetingsController } from "./meetings.controller.js";
import { MeetingsService } from "./meetings.service.js";
import { MeetingsTemporalClientService } from "./meetings-temporal-client.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, CompaniesModule, OpportunitiesModule],
  controllers: [MeetingsController],
  providers: [MeetingsService, MeetingsTemporalClientService],
  exports: [MeetingsService],
})
export class MeetingsModule {}
