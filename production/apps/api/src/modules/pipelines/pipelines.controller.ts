import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { CreateLossReasonDto, UpdateLossReasonDto } from "./dto/loss-reason.dto.js";
import { CreatePipelineDto } from "./dto/create-pipeline.dto.js";
import { CreateStageDto } from "./dto/create-stage.dto.js";
import { ReorderStageDto } from "./dto/reorder-stage.dto.js";
import { SetStageActiveDto } from "./dto/set-stage-active.dto.js";
import { UpdatePipelineDto } from "./dto/update-pipeline.dto.js";
import { UpdateStageDto } from "./dto/update-stage.dto.js";
import { LossReasonsService } from "./loss-reasons.service.js";
import { PipelinesService } from "./pipelines.service.js";

/**
 * doc 10 §6 item 1: @Inject() explícito em todo construtor Nest.
 *
 * Fase 22 (doc 12 §3/§6): endpoints de escrita reais de pipeline/etapa, todos atrás de
 * `OrgAdminGuard` (mesmo critério já usado por `AdminCommercialRulesPage`/`updateApprovalSettings`
 * — configuração comercial da organização, só o Administrador da Organização edita).
 */
@ApiTags("pipelines")
@Controller("pipelines")
export class PipelinesController {
  constructor(
    @Inject(PipelinesService) private readonly pipelines: PipelinesService,
    @Inject(LossReasonsService) private readonly lossReasons: LossReasonsService,
  ) {}

  @Get("loss-reasons")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Motivos de perda ativos — para quem pode marcar um negócio como perdido",
  })
  listLossReasons(@TenantCtx() tenantContext: TenantContext) {
    return this.lossReasons.list(tenantContext);
  }

  @Get("loss-reasons/all")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Todos os motivos de perda, inclusive os desativados (cadastro)" })
  listAllLossReasons(@TenantCtx() tenantContext: TenantContext) {
    return this.lossReasons.list(tenantContext, { todos: true });
  }

  @Post("loss-reasons")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cadastra um motivo de perda" })
  createLossReason(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreateLossReasonDto) {
    return this.lossReasons.create(tenantContext, dto);
  }

  @Patch("loss-reasons/:id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Renomeia, desativa ou reativa um motivo de perda" })
  updateLossReason(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateLossReasonDto,
  ) {
    return this.lossReasons.update(tenantContext, id, dto);
  }

  @Delete("loss-reasons/:id")
  @HttpCode(204)
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Exclui um motivo de perda (negócios já perdidos guardam o texto)" })
  removeLossReason(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.lossReasons.remove(tenantContext, id);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista pipelines reais da organização com as etapas ordenadas (Fase 22: podem ser vários por organização)",
  })
  list(@TenantCtx() tenantContext: TenantContext) {
    return this.pipelines.list(tenantContext);
  }

  @Post()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cria um pipeline novo (sem etapas) — só Administrador da Organização" })
  createPipeline(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreatePipelineDto) {
    return this.pipelines.createPipeline(tenantContext, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Renomeia um pipeline e/ou define o tipo de negócio que ele atende (doc 14 Fase 5) — só Administrador da Organização",
  })
  updatePipeline(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdatePipelineDto,
  ) {
    return this.pipelines.updatePipeline(tenantContext, id, dto);
  }

  @Patch(":id/default")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Marca este pipeline como padrão da organização (dirige o Kanban de Oportunidades e novas oportunidades) — só Administrador da Organização",
  })
  setDefaultPipeline(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.pipelines.setDefaultPipeline(tenantContext, id);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @HttpCode(204)
  @ApiOperation({
    summary:
      "Exclui um pipeline (409 se houver oportunidade usando ele) — só Administrador da Organização",
  })
  removePipeline(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.pipelines.removePipeline(tenantContext, id);
  }

  @Post(":pipelineId/stages")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cria uma etapa real no pipeline — só Administrador da Organização" })
  createStage(
    @TenantCtx() tenantContext: TenantContext,
    @Param("pipelineId") pipelineId: string,
    @Body() dto: CreateStageDto,
  ) {
    return this.pipelines.createStage(tenantContext, pipelineId, dto);
  }

  @Patch("stages/:id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita nome/tipo/critérios/probabilidade de uma etapa — só Administrador da Organização",
  })
  updateStage(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdateStageDto,
  ) {
    return this.pipelines.updateStage(tenantContext, id, dto);
  }

  @Patch("stages/:id/order")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Reordena uma etapa dentro do pipeline (renumera as demais) — só Administrador da Organização",
  })
  reorderStage(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: ReorderStageDto,
  ) {
    return this.pipelines.reorderStage(tenantContext, id, dto.order);
  }

  @Delete("stages/:id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @HttpCode(204)
  @ApiOperation({
    summary:
      "Exclui uma etapa (409 se houver oportunidade nela — desative em vez de excluir) — só Administrador da Organização",
  })
  removeStage(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.pipelines.removeStage(tenantContext, id);
  }

  @Patch("stages/:id/active")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Ativa/desativa uma etapa (não some do histórico, só deixa de aceitar novas oportunidades) — só Administrador da Organização",
  })
  setStageActive(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: SetStageActiveDto,
  ) {
    return this.pipelines.setStageActive(tenantContext, id, dto.active);
  }
}
