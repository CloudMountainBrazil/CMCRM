import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { PlatformOperationsService } from "./platform-operations.service.js";

/**
 * `GET /platform-operations/status` (doc 10 §3 Fase 12, doc 07 §2.17) — alimenta "Dados e
 * branding"/"Assinatura e contrato" na Administração (`AdminOrganizationPage`), dado real
 * vindo do CMSaaS via heartbeat cacheado. Sem guard extra além de `JwtAuthGuard` (leitura,
 * não sensível — nome/cidade/estado/logo/plano já era o que a tela sempre mostrou, mesmo
 * padrão de `AnalyticsController`).
 */
@ApiTags("platform-operations")
@Controller("platform-operations")
export class PlatformOperationsController {
  constructor(
    @Inject(PlatformOperationsService)
    private readonly platformOperations: PlatformOperationsService,
  ) {}

  @Get("status")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Snapshot real do heartbeat mais recente contra o CMSaaS (branding, plano, contrato, status da licença) — null se nenhum heartbeat rodou ainda",
  })
  getStatus() {
    return this.platformOperations.getStatus();
  }
}
