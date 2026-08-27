import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PresalesController } from "./presales.controller.js";
import { PresalesService } from "./presales.service.js";
import { PresalesTemporalClientService } from "./presales-temporal-client.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [PresalesController],
  providers: [PresalesService, PresalesTemporalClientService],
  exports: [PresalesService],
})
export class PresalesModule {}
