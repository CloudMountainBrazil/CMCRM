import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PresalesTemporalClientService } from "../presales/presales-temporal-client.service.js";
import { VerticalsController } from "./verticals.controller.js";
import { VerticalsService } from "./verticals.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [VerticalsController],
  providers: [VerticalsService, PresalesTemporalClientService],
})
export class VerticalsModule {}
