import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { OrgAdminGuard } from "./org-admin.guard.js";
import { PermissionProfilesController } from "./permission-profiles.controller.js";
import { PermissionProfilesService } from "./permission-profiles.service.js";

@Module({
  imports: [IdentityModule],
  controllers: [PermissionProfilesController],
  providers: [PermissionProfilesService, OrgAdminGuard],
  exports: [PermissionProfilesService, OrgAdminGuard],
})
export class PermissionsModule {}
