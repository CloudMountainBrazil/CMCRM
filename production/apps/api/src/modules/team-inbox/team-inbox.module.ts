import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { TeamInboxController } from "./team-inbox.controller.js";
import { TeamInboxService } from "./team-inbox.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [TeamInboxController],
  providers: [TeamInboxService],
})
export class TeamInboxModule {}
