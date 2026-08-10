import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { SalesTargetsController } from "./sales-targets.controller.js";
import { SalesTargetsService } from "./sales-targets.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [SalesTargetsController],
  providers: [SalesTargetsService],
  exports: [SalesTargetsService],
})
export class SalesTargetsModule {}
