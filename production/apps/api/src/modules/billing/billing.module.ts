import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PlatformOperationsModule } from "../platform-operations/platform-operations.module.js";
import { BillingController } from "./billing.controller.js";
import { BillingService } from "./billing.service.js";
import { AiBillingCardService } from "./ai-billing-card.service.js";
import { AiUsageService } from "./ai-usage.service.js";
import { BillingTemporalClientService } from "./billing-temporal-client.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule, PlatformOperationsModule],
  controllers: [BillingController],
  providers: [BillingService, AiBillingCardService, AiUsageService, BillingTemporalClientService],
  exports: [BillingService, AiBillingCardService, AiUsageService],
})
export class BillingModule {}
