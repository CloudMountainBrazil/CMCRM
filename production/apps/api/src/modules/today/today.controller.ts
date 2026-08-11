import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { TodayService } from "./today.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("today")
@Controller("today")
export class TodayController {
  constructor(@Inject(TodayService) private readonly today: TodayService) {}

  @Get("metrics")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "4 KPIs reais de Meu Dia (doc 12 §3 Fase 2) — pipeline sob responsabilidade, tempo médio de resposta, aprovação de recomendações de IA, cobertura de stakeholders. Calculados ao vivo, nenhum valor fixo.",
  })
  getMetrics(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.today.getMetrics(tenantContext, viewerEmail);
  }

  @Get("recommendations")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Fila real de recomendações de IA pendentes (doc 12 §3 Fase 2) — religa `approvals` categoria 'ia' (Fase 10 do Gate F) + `ai_runs` para a confiança, nenhum agente novo criado aqui.",
  })
  getRecommendations(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    return this.today.getRecommendations(tenantContext, viewerEmail);
  }
}
