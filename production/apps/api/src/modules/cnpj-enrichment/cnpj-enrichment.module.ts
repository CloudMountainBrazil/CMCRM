import { Module } from "@nestjs/common";
import { CnpjEnrichmentController } from "./cnpj-enrichment.controller.js";
import { CnpjEnrichmentService } from "./cnpj-enrichment.service.js";
import { SimpleRateLimitGuard } from "./simple-rate-limit.guard.js";

@Module({
  controllers: [CnpjEnrichmentController],
  providers: [CnpjEnrichmentService, SimpleRateLimitGuard],
  exports: [CnpjEnrichmentService],
})
export class CnpjEnrichmentModule {}
