import {
  Body,
  Controller,
  Delete,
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
import { CreateOpportunityProductDto } from "./dto/create-opportunity-product.dto.js";
import { UpdateOpportunityProductDto } from "./dto/update-opportunity-product.dto.js";
import { OpportunityProductsService } from "./opportunity-products.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("opportunity-products")
@Controller("opportunity-products")
export class OpportunityProductsController {
  constructor(
    @Inject(OpportunityProductsService)
    private readonly opportunityProducts: OpportunityProductsService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Produtos vinculados diretamente a uma oportunidade, fora de proposta (?opportunityId= obrigatório)",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId?: string,
  ) {
    return this.opportunityProducts.list(tenantContext, viewerEmail, opportunityId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Vincula um produto do catálogo a uma oportunidade (?opportunityId= obrigatório)",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId: string | undefined,
    @Body() dto: CreateOpportunityProductDto,
  ) {
    return this.opportunityProducts.create(
      tenantContext,
      viewerEmail,
      opportunityId,
      tenantContext.actorUserId ?? null,
      dto,
    );
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita quantidade/preço estimado/observações — recusa se o item já foi promovido a Proposta",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId: string | undefined,
    @Param("id") id: string,
    @Body() dto: UpdateOpportunityProductDto,
  ) {
    return this.opportunityProducts.update(tenantContext, viewerEmail, opportunityId, id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove o vínculo — recusa se o item já foi promovido a Proposta" })
  remove(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId: string | undefined,
    @Param("id") id: string,
  ) {
    return this.opportunityProducts.remove(tenantContext, viewerEmail, opportunityId, id);
  }

  @Get("approved-bom")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "BOM somente leitura da proposta aprovada mais recente (D21, mesma proposta que decidiu o valor da oportunidade; { proposal: null } quando não há nenhuma)",
  })
  approvedBom(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId?: string,
  ) {
    return this.opportunityProducts.approvedBom(tenantContext, viewerEmail, opportunityId);
  }

  @Post("promote")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Promove todos os itens de rascunho ainda não promovidos desta oportunidade para uma Proposta real (POST /proposals) — um clique, preço recalculado pelo catálogo atual",
  })
  promote(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId: string | undefined,
  ) {
    return this.opportunityProducts.promote(tenantContext, viewerEmail, opportunityId);
  }
}
