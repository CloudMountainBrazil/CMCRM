import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { VerticalsController } from "./verticals.controller.js";
import { VerticalsService } from "./verticals.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [VerticalsController],
  providers: [VerticalsService],
})
export class VerticalsModule {}
