import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PlatformOperationsController } from "./platform-operations.controller.js";
import { PlatformOperationsService } from "./platform-operations.service.js";
import { SubscriptionService } from "./subscription.service.js";

@Module({
  imports: [IdentityModule],
  controllers: [PlatformOperationsController],
  providers: [PlatformOperationsService, SubscriptionService],
  exports: [PlatformOperationsService, SubscriptionService],
})
export class PlatformOperationsModule {}
