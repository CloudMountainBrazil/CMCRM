import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CreateOpportunityDto } from "./dto/create-opportunity.dto.js";
import { MoveStageDto } from "./dto/move-stage.dto.js";
import { UpdateOpportunityDto } from "./dto/update-opportunity.dto.js";
import { OpportunitiesService } from "./opportunities.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("opportunities")
@Controller("opportunities")
export class OpportunitiesController {
  constructor(@Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista oportunidades reais visíveis ao perfil do usuário (Gestor: só a equipe; Pré-vendas: só vinculadas)",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("q") q?: string,
    @Query("companyId") companyId?: string,
  ) {
    return this.opportunities.list(tenantContext, viewerEmail, q, companyId);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Oportunidade real por id (404 se fora do escopo de visibilidade do perfil)",
  })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.opportunities.findById(tenantContext, viewerEmail, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria oportunidade real roteada pelo TIPO DE NEGÓCIO (doc 14 Fase 5): cai no pipeline que atende o tipo, com fallback para o padrão",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateOpportunityDto,
  ) {
    return this.opportunities.create(tenantContext, viewerEmail, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Edita campos da oportunidade (não move de etapa — ver PATCH /:id/stage)",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateOpportunityDto,
  ) {
    return this.opportunities.update(tenantContext, viewerEmail, id, dto);
  }

  @Patch(":id/stage")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Move a oportunidade de etapa com validação real de campos obrigatórios (item 43 do doc08), grava histórico",
  })
  moveStage(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: MoveStageDto,
  ) {
    return this.opportunities.moveStage(tenantContext, viewerEmail, id, dto);
  }

  @Post(":id/reroute")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Move a oportunidade para o pipeline que atende o tipo de negócio dela (doc 14 Fase 5) — ação explícita, grava histórico de etapa",
  })
  reroute(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.opportunities.reroute(tenantContext, viewerEmail, id);
  }

  @Get(":id/sla-events")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Histórico real de reatribuição/alerta de SLA gravado pela varredura do Temporal (ADR 0003), nunca pelo frontend",
  })
  listSlaEvents(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.opportunities.listSlaEvents(tenantContext, viewerEmail, id);
  }
}
