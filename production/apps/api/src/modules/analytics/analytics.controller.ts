import { Body, Controller, Get, Inject, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ReportsViewGuard } from "../permissions/reports-view.guard.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { AnalyticsService } from "./analytics.service.js";
import { BulkActionDto } from "./dto/bulk-action.dto.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";

/**
 * `GET /analytics/*` (doc 10 §3 Fase 11) — só leitura agregada; o recorte de visibilidade por
 * perfil já é aplicado dentro de `AnalyticsService` via o `list()` de cada módulo dono.
 *
 * Fase 1 do doc 14: até aqui não havia fronteira nenhuma além do JWT — qualquer usuário
 * autenticado via todos os números da organização, embora o catálogo de perfis (doc 01
 * §13.3/§13.5) diga "Relatórios: sem acesso" para dois dos quatro perfis do catálogo original (o Diretor veio depois; hoje são 5). `ReportsViewGuard`
 * torna isso configurável de verdade: a capacidade `reports.view` nasceu concedida aos 4
 * perfis de sistema (nenhuma organização existente perde acesso), e um perfil novo criado
 * sem ela recebe 403 real aqui.
 */
@ApiTags("analytics")
@Controller("analytics")
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {}

  @Get("pipeline-overview")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Agregados reais de pipeline (aberto, ganho, em risco, tarefas atrasadas, empresas) — calculados ao vivo, nenhum valor fixo",
  })
  pipelineOverview(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.analytics.pipelineOverview(tenantContext, viewerEmail);
  }

  @Get("pipeline-risk")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Oportunidades abertas em risco (heurística real de risks/próxima ação), filtro opcional por equipe",
  })
  pipelineRisk(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("teamId") teamId?: string,
    @Query("severity") severity?: string,
  ) {
    return this.analytics.pipelineRisk(tenantContext, viewerEmail, teamId, severity);
  }

  @Get("data-quality")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lacunas reais de qualidade de dado: oportunidades sem próxima ação, pessoas sem telefone, leads com correspondência ambígua, empresas sem grupo econômico",
  })
  dataQuality(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("kind") kind?: string,
  ) {
    return this.analytics.dataQuality(tenantContext, viewerEmail, kind);
  }

  @Get("pipeline-management")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Visão gerencial de Pipeline (doc 14 Fase 5): previsão por mês, conversão e tempo médio por etapa, gargalo, comparação entre pipelines e por vendedor, negócios parados",
  })
  pipelineManagement(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("pipelineId") pipelineId?: string,
    @Query("dealType") dealType?: string,
  ) {
    return this.analytics.pipelineManagement(tenantContext, viewerEmail, { pipelineId, dealType });
  }

  @Get("metric-catalog")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Catálogo de métricas de meta (4 grupos), com unidade, direção e de onde sai o número apurado",
  })
  metricCatalog() {
    return this.analytics.metricCatalog();
  }

  @Get("health-trend")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Série histórica real de saúde do pipeline/qualidade (snapshots diários do Temporal) — vazia até a primeira varredura",
  })
  healthTrend(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("days") days?: string,
  ) {
    // Baixo B1 da revisão: `Number("abc")` é `NaN`, e `Math.min(Math.max(NaN, 1), 365)` continua
    // `NaN` — o `.limit(NaN)` derrubava a query com 500. Só número finito passa.
    const parsed = days === undefined ? undefined : Number(days);
    return this.analytics.healthTrend(
      tenantContext,
      viewerEmail,
      parsed !== undefined && Number.isFinite(parsed) ? parsed : undefined,
    );
  }

  @Post("bulk-action")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Ação em lote sobre itens de qualidade/risco: criar tarefa ou atribuir responsável, item a item, reportando cada falha",
  })
  bulkAction(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: BulkActionDto,
  ) {
    return this.analytics.bulkAction(tenantContext, viewerEmail, dto);
  }

  @Get("closing-metrics")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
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
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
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
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Taxa de conversão e receita ganha por origem de lead" })
  leadOriginPerformance(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    return this.analytics.leadOriginPerformance(tenantContext, viewerEmail);
  }

  @Get("forecast")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cobertura de pipeline, forecast ponderado e atingimento real, por meta de vendas cadastrada",
  })
  forecast(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.analytics.forecast(tenantContext, viewerEmail);
  }
}
