import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { CnpjEnrichmentController } from "./cnpj-enrichment.controller.js";
import { CnpjEnrichmentService } from "./cnpj-enrichment.service.js";
import { PostInstallAuthGuard } from "./post-install-auth.guard.js";
import { SimpleRateLimitGuard } from "./simple-rate-limit.guard.js";

@Module({
  imports: [IdentityModule],
  controllers: [CnpjEnrichmentController],
  providers: [CnpjEnrichmentService, SimpleRateLimitGuard, PostInstallAuthGuard],
  exports: [CnpjEnrichmentService],
})
export class CnpjEnrichmentModule {}
