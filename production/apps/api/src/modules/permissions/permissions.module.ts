import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { AiGovernanceGuard } from "./ai-governance.guard.js";
import { BusinessWriteGuard } from "./business-write.guard.js";
import { OrgAdminGuard } from "./org-admin.guard.js";
import { PermissionProfilesController } from "./permission-profiles.controller.js";
import { PermissionProfilesService } from "./permission-profiles.service.js";
import { ReportsViewGuard } from "./reports-view.guard.js";
import { SalesTargetWriteGuard } from "./sales-target-write.guard.js";

@Module({
  imports: [IdentityModule],
  controllers: [PermissionProfilesController],
  providers: [
    PermissionProfilesService,
    OrgAdminGuard,
    BusinessWriteGuard,
    AiGovernanceGuard,
    SalesTargetWriteGuard,
    ReportsViewGuard,
  ],
  exports: [
    PermissionProfilesService,
    OrgAdminGuard,
    BusinessWriteGuard,
    AiGovernanceGuard,
    SalesTargetWriteGuard,
    ReportsViewGuard,
  ],
})
export class PermissionsModule {}
