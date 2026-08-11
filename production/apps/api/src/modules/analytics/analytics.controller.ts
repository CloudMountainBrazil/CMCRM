import { Controller, Get, Inject, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { AnalyticsService } from "./analytics.service.js";

/**
 * `GET /analytics/*` (doc 10 §3 Fase 11) — só leitura agregada, mesmo padrão de guard que as
 * demais listagens do sistema (`JwtAuthGuard` global, sem guard extra — ver
 * `OpportunitiesController.list`): o recorte de visibilidade por perfil já é aplicado dentro
 * de `AnalyticsService` via o `list()` de cada módulo dono, não precisa de um segundo guard
 * aqui.
 */
@ApiTags("analytics")
@Controller("analytics")
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {}

  @Get("pipeline-overview")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Agregados reais de pipeline (aberto, ganho, em risco, tarefas atrasadas, empresas) — calculados ao vivo, nenhum valor fixo",
  })
  pipelineOverview(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.analytics.pipelineOverview(tenantContext, viewerEmail);
  }

  @Get("pipeline-risk")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Oportunidades abertas em risco (heurística real de risks/próxima ação), filtro opcional por equipe",
  })
  pipelineRisk(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("teamId") teamId?: string,
  ) {
    return this.analytics.pipelineRisk(tenantContext, viewerEmail, teamId);
  }

  @Get("data-quality")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lacunas reais de qualidade de dado: oportunidades sem próxima ação, pessoas sem telefone, leads com correspondência ambígua, empresas sem grupo econômico",
  })
  dataQuality(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.analytics.dataQuality(tenantContext, viewerEmail);
  }

  @Get("closing-metrics")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Win rate, ciclo de vendas médio e motivo de perda agregado (geral ou filtrado por período)",
  })
  closingMetrics(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("periodStart") periodStart?: string,
    @Query("periodEnd") periodEnd?: string,
  ) {
    return this.analytics.closingMetrics(tenantContext, viewerEmail, periodStart, periodEnd);
  }

  @Get("seller-activity")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Reuniões/tarefas concluídas/comunicações por vendedor num período (default: mês corrente)",
  })
  sellerActivity(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("periodStart") periodStart?: string,
    @Query("periodEnd") periodEnd?: string,
  ) {
    return this.analytics.sellerActivity(tenantContext, viewerEmail, periodStart, periodEnd);
  }

  @Get("lead-origin-performance")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Taxa de conversão e receita ganha por origem de lead" })
  leadOriginPerformance(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    return this.analytics.leadOriginPerformance(tenantContext, viewerEmail);
  }

  @Get("forecast")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cobertura de pipeline, forecast ponderado e atingimento real, por meta de vendas cadastrada",
  })
  forecast(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.analytics.forecast(tenantContext, viewerEmail);
  }
}
