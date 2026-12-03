import { Module } from "@nestjs/common";
import { AuditEventModule } from "../audit/audit-event.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PlatformOperationsController } from "./platform-operations.controller.js";
import { PlatformOperationsService } from "./platform-operations.service.js";
import { SubscriptionService } from "./subscription.service.js";
import { UpdatesService } from "./updates.service.js";

@Module({
  imports: [IdentityModule, AuditEventModule],
  controllers: [PlatformOperationsController],
  providers: [PlatformOperationsService, SubscriptionService, UpdatesService],
  exports: [PlatformOperationsService, SubscriptionService, UpdatesService],
})
export class PlatformOperationsModule {}
