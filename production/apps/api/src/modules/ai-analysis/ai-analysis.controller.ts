import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { HeavyQuotaService } from "../shared/heavy-quota.service.js";
import { AiAnalysisService } from "./ai-analysis.service.js";
import { AiAnalysisThreadsService } from "./ai-analysis-threads.service.js";
import { AiAnalysisSchedulesService } from "./ai-analysis-schedules.service.js";
import { AnalysisSuggestionsService } from "./analysis-suggestions.service.js";
import { ANALYSIS_GALLERY } from "./analysis-gallery.js";
import { AskAiAnalysisDto } from "./dto/ask-ai-analysis.dto.js";
import { CreateAnalysisScheduleDto } from "./dto/create-analysis-schedule.dto.js";
import { SaveAiAnalysisDto } from "./dto/save-ai-analysis.dto.js";
import { TriggerAiAnalysisDto } from "./dto/trigger-ai-analysis.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("ai-analysis")
@Controller("ai-analysis")
export class AiAnalysisController {
  constructor(
    @Inject(AiAnalysisService) private readonly aiAnalysis: AiAnalysisService,
    @Inject(AiAnalysisThreadsService) private readonly threads: AiAnalysisThreadsService,
    @Inject(AiAnalysisSchedulesService) private readonly schedules: AiAnalysisSchedulesService,
    @Inject(AnalysisSuggestionsService) private readonly suggestions: AnalysisSuggestionsService,
    @Inject(HeavyQuotaService) private readonly heavyQuota: HeavyQuotaService,
  ) {}

  /**
   * Galeria de análises prontas (doc 14 §2 Fase 6, escopo 3). Catálogo de código — cada cartão
   * é um pedido que o agente sabe responder com as ferramentas que ele TEM.
   */
  @Get("gallery")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Análises prontas da galeria, com o pedido real que cada uma dispara." })
  gallery() {
    return ANALYSIS_GALLERY;
  }

  /**
   * Sugestões a partir do dado real. **Detecção determinística de variação; a IA só redige** —
   * este endpoint não chama modelo nenhum, custo zero.
   */
  @Get("suggestions")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Sugestões de análise detectadas no dado real (variação mês a mês calculada no banco, sem LLM).",
  })
  listSuggestions(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.suggestions.list(tenantContext, viewerEmail);
  }

  @Get("threads")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Conversas de análise do usuário autenticado (refinamento conversacional).",
  })
  listThreads(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.threads.list(tenantContext, viewerEmail);
  }

  @Post("threads/ask")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Pergunta uma análise nova ou REFINA uma existente (passando threadId) — o histórico da conversa é reenviado ao agente, mesmo mecanismo do copiloto.",
  })
  async ask(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: AskAiAnalysisDto,
  ) {
    // Cada turno é uma execução paga: a cota pesada por usuário vale para o refino também (A4).
    await this.heavyQuota.consume(viewerEmail, "ai-analysis-ask");
    return this.threads.ask(tenantContext, viewerEmail, dto);
  }

  @Get("threads/:id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Conversa de análise com todos os turnos e resultados reais." })
  getThread(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.threads.get(tenantContext, viewerEmail, id);
  }

  @Get("threads/:id/runs/:runId")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Polling do turno: ao concluir, consolida a resposta como turno do assistente.",
  })
  consolidateThreadRun(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("runId", ParseUUIDPipe) runId: string,
  ) {
    return this.threads.consolidateRun(tenantContext, viewerEmail, id, runId);
  }

  @Delete("threads/:id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove uma conversa de análise do próprio usuário." })
  removeThread(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.threads.remove(tenantContext, viewerEmail, id);
  }

  @Get("schedules")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Análises agendadas da organização, com o resultado real da última execução.",
  })
  listSchedules(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.schedules.list(tenantContext, viewerEmail);
  }

  @Post("schedules")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Agenda uma análise recorrente. A execução respeita a MESMA guarda de orçamento de IA dos demais agentes e registra quando foi pulada por teto estourado.",
  })
  createSchedule(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateAnalysisScheduleDto,
  ) {
    return this.schedules.create(tenantContext, viewerEmail, dto);
  }

  @Post("schedules/:id/toggle")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Liga/desliga um agendamento." })
  toggleSchedule(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: { enabled: boolean },
  ) {
    return this.schedules.setEnabled(tenantContext, viewerEmail, id, Boolean(body?.enabled));
  }

  @Delete("schedules/:id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove um agendamento." })
  removeSchedule(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.schedules.remove(tenantContext, viewerEmail, id);
  }

  @Post("run")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Dispara execução real do agente Análise de IA a partir de um prompt livre (doc 12 §3 Fase 19, Parte B) — mesmo pipeline/orçamento de IA já real dos outros agentes.",
  })
  async run(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: TriggerAiAnalysisDto,
  ) {
    await this.heavyQuota.consume(viewerEmail, "ai-analysis-run");
    return this.aiAnalysis.trigger(tenantContext, viewerEmail, dto.prompt);
  }

  @Get("runs/:id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Acompanha (polling) uma execução real da Análise de IA disparada por qualquer usuário — não restrito à governança de IA (`AiGovernanceGuard`).",
  })
  getRun(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.aiAnalysis.getRun(tenantContext, viewerEmail, id);
  }

  @Post("saved")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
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
  list(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.aiAnalysis.list(tenantContext, viewerEmail);
  }

  @Get("saved/:id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Reabre uma análise de IA real salva" })
  getSaved(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.aiAnalysis.getSaved(tenantContext, viewerEmail, id);
  }

  @Delete("saved/:id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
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
