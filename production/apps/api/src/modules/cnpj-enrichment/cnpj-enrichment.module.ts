import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { CnpjEnrichmentController } from "./cnpj-enrichment.controller.js";
import { CnpjEnrichmentService } from "./cnpj-enrichment.service.js";
import { CnpjLookupRateLimitGuard } from "./cnpj-lookup-rate-limit.guard.js";
import { CnpjOcrTemporalClientService } from "./cnpj-ocr-temporal-client.service.js";
import { PostInstallAuthGuard } from "./post-install-auth.guard.js";
import { SimpleRateLimitGuard } from "./simple-rate-limit.guard.js";

@Module({
  imports: [IdentityModule],
  controllers: [CnpjEnrichmentController],
  // `JwtAuthGuard` precisa estar aqui explicitamente: `PostInstallAuthGuard` o injeta via
  // CONSTRUTOR (DI real), diferente de `@UseGuards(JwtAuthGuard)` (que o NestJS resolve
  // implicitamente por decorator sem exigir provider declarado). `IdentityModule` exporta
  // só `KeycloakJwtService`/`KeycloakAdminService`, nunca o guard em si -- achado real
  // descoberto rodando `test/integration/approvals.spec.ts` (que monta `CompaniesModule` ->
  // `CnpjEnrichmentModule` de verdade): sem esta linha, o boot do módulo falha
  // ("Nest can't resolve dependencies of PostInstallAuthGuard").
  providers: [
    CnpjEnrichmentService,
    CnpjOcrTemporalClientService,
    SimpleRateLimitGuard,
    CnpjLookupRateLimitGuard,
    JwtAuthGuard,
    PostInstallAuthGuard,
  ],
  exports: [CnpjEnrichmentService],
})
export class CnpjEnrichmentModule {}
