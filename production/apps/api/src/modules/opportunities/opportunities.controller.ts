import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AssignOwnerDto } from "./dto/assign-owner.dto.js";
import { CreateOpportunityDto } from "./dto/create-opportunity.dto.js";
import { MoveStageDto, SaleDateDto } from "./dto/move-stage.dto.js";
import { UpdateOpportunityDto } from "./dto/update-opportunity.dto.js";
import { RiscoInterceptor } from "./risco.interceptor.js";
import { OpportunitiesService } from "./opportunities.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("opportunities")
@Controller("opportunities")
@UseInterceptors(RiscoInterceptor)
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
    /** U-CRMB-22 onda 4 — filtro de lista por campo personalizado (os dois sempre juntos). */
    @Query("customFieldId") customFieldId?: string,
    @Query("customFieldValue") customFieldValue?: string,
    /** 0174: id do item, ou `sem` para "Sem vertical". */
    @Query("verticalId") verticalId?: string,
    @Query("subverticalId") subverticalId?: string,
  ) {
    return this.opportunities.list(
      tenantContext,
      viewerEmail,
      q,
      companyId,
      customFieldId?.trim() || undefined,
      customFieldValue?.trim() || undefined,
      verticalId?.trim() || undefined,
      subverticalId?.trim() || undefined,
    );
  }

  /**
   * F6 do doc 16 (D13) — a fila de oportunidades sem dono.
   *
   * Declarada ANTES de `@Get(":id")` de propósito: `sem-dono` casaria com o parâmetro de rota e
   * viraria uma busca por uma oportunidade de id "sem-dono", que responde 404. É o mesmo cuidado
   * de ordem que o curinga da porta de máquina tem, pelo mesmo motivo.
   */
  @Get("sem-dono")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Oportunidades abertas sem responsável (D13) — só administrador, executivo ou gestor comercial",
  })
  listUnassigned(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("verticalId") verticalId?: string,
    @Query("subverticalId") subverticalId?: string,
  ) {
    return this.opportunities.listUnassigned(
      tenantContext,
      viewerEmail,
      verticalId?.trim() || undefined,
      subverticalId?.trim() || undefined,
    );
  }

  @Patch("sem-dono/:id/dono")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Adota da fila de sem dono ou troca o responsável (CRM-L13: Administrador, Gestor da equipe e Diretor; dono atual pode estar inativo; destino ativo com perfil comercial)",
  })
  assignUnassigned(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: AssignOwnerDto,
  ) {
    return this.opportunities.assignOwner(tenantContext, viewerEmail, id, dto.ownerUserId);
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
    // AUD-CMCRM-002: o editor generico nao reatribui o dono (docs/05-DECISOES.md). A troca vai
    // pela fila, que exige `perfilPodeAtribuir`. Recusa so na entrada HTTP: o servico `update`
    // segue aceitando `ownerUserId` para os chamadores internos (lote do analytics).
    if (dto.ownerUserId !== undefined) {
      throw new BadRequestException(
        "a troca de responsável é feita pela fila de atribuição (PATCH /opportunities/sem-dono/:id/dono) ou pela ação Atribuir responsável",
      );
    }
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

  @Patch(":id/sale-date")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Corrige a data da venda ganha; mês anterior pede justificativa e avisa o gestor (R4-8.3)",
  })
  correctSaleDate(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: SaleDateDto,
  ) {
    return this.opportunities.corrigirDataDaVenda(tenantContext, viewerEmail, id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @HttpCode(204)
  @ApiOperation({
    summary:
      "Exclusão lógica da oportunidade (D-EXCLUIR-OPORTUNIDADE) — só Administrador da Organização, só enquanto aberta; ganha/perdida não se desfazem",
  })
  remove(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.opportunities.remove(tenantContext, id);
  }

  @Get(":id/reopenings")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Reaberturas (ganha/perdida -> aberta) com o desfecho anterior, o motivo da perda, quem reabriu e quando (CRM-G3b)",
  })
  listReopenings(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.opportunities.listReopenings(tenantContext, viewerEmail, id);
  }

  @Get(":id/timeline")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Linha do tempo do negócio (criação, proposta enviada, aprovações, aceite/recusa, ganho/perda, troca de responsável) sem o detalhe técnico da auditoria; 404 fora do escopo de visibilidade (CRM-CADEIA)",
  })
  listTimeline(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.opportunities.listTimeline(tenantContext, viewerEmail, id);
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
