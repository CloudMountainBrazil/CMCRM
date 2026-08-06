import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { AuditController } from "./audit.controller.js";
import { AuditService } from "./audit.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
