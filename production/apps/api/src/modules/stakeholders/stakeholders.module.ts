import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { StakeholdersController } from "./stakeholders.controller.js";
import { StakeholdersService } from "./stakeholders.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, OpportunitiesModule],
  controllers: [StakeholdersController],
  providers: [StakeholdersService],
  exports: [StakeholdersService],
})
export class StakeholdersModule {}
