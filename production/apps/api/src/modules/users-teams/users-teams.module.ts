import { Module } from "@nestjs/common";
import { PasswordPolicyModule } from "../password-policy/password-policy.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { TeamsController } from "./teams.controller.js";
import { UsersController } from "./users.controller.js";
import { UsersTeamsService } from "./users-teams.service.js";
import { UsersListAdminGuard } from "./users-list-admin.guard.js";

@Module({
  imports: [IdentityModule, PermissionsModule, PasswordPolicyModule],
  controllers: [UsersController, TeamsController],
  providers: [UsersTeamsService, UsersListAdminGuard],
  exports: [UsersTeamsService],
})
export class UsersTeamsModule {}
