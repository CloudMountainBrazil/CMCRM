import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { DbModule } from "./db/db.module.js";
import { HealthModule } from "./modules/health/health.module.js";
import { IdentityModule } from "./modules/identity/identity.module.js";
import { OrganizationsModule } from "./modules/organizations/organizations.module.js";
import { PermissionsModule } from "./modules/permissions/permissions.module.js";
import { UsersTeamsModule } from "./modules/users-teams/users-teams.module.js";

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, IdentityModule, PermissionsModule, UsersTeamsModule, OrganizationsModule, HealthModule],
})
export class AppModule {}
