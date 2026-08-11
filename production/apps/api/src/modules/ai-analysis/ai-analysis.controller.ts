import { Body, Controller, Delete, Get, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { AiAnalysisService } from "./ai-analysis.service.js";
import { SaveAiAnalysisDto } from "./dto/save-ai-analysis.dto.js";
import { TriggerAiAnalysisDto } from "./dto/trigger-ai-analysis.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("ai-analysis")
@Controller("ai-analysis")
export class AiAnalysisController {
  constructor(@Inject(AiAnalysisService) private readonly aiAnalysis: AiAnalysisService) {}

  @Post("run")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Dispara execução real do agente Análise de IA a partir de um prompt livre (doc 12 §3 Fase 19, Parte B) — mesmo pipeline/orçamento de IA já real dos outros agentes.",
  })
  run(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: TriggerAiAnalysisDto,
  ) {
    return this.aiAnalysis.trigger(tenantContext, viewerEmail, dto.prompt);
  }

  @Get("runs/:id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Acompanha (polling) uma execução real da Análise de IA disparada por qualquer usuário — não restrito à governança de IA (`AiGovernanceGuard`).",
  })
  getRun(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.aiAnalysis.getRun(tenantContext, id);
  }

  @Post("saved")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Salva com nome uma análise real já concluída, para reabrir depois" })
  save(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: SaveAiAnalysisDto,
  ) {
    return this.aiAnalysis.save(tenantContext, viewerEmail, dto);
  }

  @Get("saved")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Lista análises de IA reais salvas pela organização" })
  list(@TenantCtx() tenantContext: TenantContext) {
    return this.aiAnalysis.list(tenantContext);
  }

  @Get("saved/:id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Reabre uma análise de IA real salva" })
  getSaved(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.aiAnalysis.getSaved(tenantContext, id);
  }

  @Delete("saved/:id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Remove uma análise de IA salva — restrito ao criador ou a Administrador/Executivo Comercial",
  })
  removeSaved(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.aiAnalysis.removeSaved(tenantContext, viewerEmail, id);
  }
}
