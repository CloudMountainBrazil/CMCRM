import { Body, Controller, Delete, Get, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { ReportsViewGuard } from "../permissions/reports-view.guard.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { CreateReportDefinitionDto } from "./dto/create-report-definition.dto.js";
import { ReportDefinitionsService } from "./report-definitions.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("report-definitions")
@Controller("report-definitions")
export class ReportDefinitionsController {
  constructor(
    @Inject(ReportDefinitionsService) private readonly reportDefinitions: ReportDefinitionsService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Lista relatórios manuais reais salvos pela organização (doc 12 §3 Fase 19, Parte A)",
  })
  list(@TenantCtx() tenantContext: TenantContext) {
    return this.reportDefinitions.list(tenantContext);
  }

  /** Gravar exige `business.write` (Visualizador é só leitura); `reports.view` continua o piso de leitura. */
  @Post()
  @UseGuards(JwtAuthGuard, ReportsViewGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Salva uma definição real de relatório manual (métrica/dimensão/filtro/tipo de gráfico)",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateReportDefinitionDto,
  ) {
    return this.reportDefinitions.create(tenantContext, viewerEmail, dto);
  }

  @Post("preview")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Executa uma definição de relatório sem persistir — usado ao montar o relatório antes de salvar",
  })
  preview(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateReportDefinitionDto,
  ) {
    return this.reportDefinitions.preview(tenantContext, viewerEmail, dto);
  }

  @Get(":id/data")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Reexecuta um relatório manual já salvo e devolve o dado real atual (reabertura, doc 12 §3 Fase 19)",
  })
  getData(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.reportDefinitions.getData(tenantContext, viewerEmail, id);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, ReportsViewGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Remove um relatório manual salvo — restrito ao criador ou a Administrador/Executivo Comercial",
  })
  remove(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.reportDefinitions.remove(tenantContext, viewerEmail, id);
  }
}
