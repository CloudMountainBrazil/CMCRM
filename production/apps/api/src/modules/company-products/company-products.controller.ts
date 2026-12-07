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
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CompanyProductsService } from "./company-products.service.js";
import { CreateCompanyProductDto } from "./dto/create-company-product.dto.js";
import { UpdateCompanyProductDto } from "./dto/update-company-product.dto.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("company-products")
@Controller("company-products")
export class CompanyProductsController {
  constructor(
    @Inject(CompanyProductsService) private readonly companyProducts: CompanyProductsService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Produtos vinculados diretamente a uma empresa (?companyId= obrigatório) — puro registro/histórico, nunca vira proposta",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("companyId") companyId?: string,
  ) {
    return this.companyProducts.list(tenantContext, companyId, viewerEmail);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Vincula um produto do catálogo a uma empresa (?companyId= obrigatório)",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("companyId") companyId: string | undefined,
    @Body() dto: CreateCompanyProductDto,
  ) {
    return this.companyProducts.create(
      tenantContext,
      companyId,
      tenantContext.actorUserId ?? null,
      dto,
      viewerEmail,
    );
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Edita quantidade/preço estimado/observações de um vínculo" })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("companyId") companyId: string | undefined,
    @Param("id") id: string,
    @Body() dto: UpdateCompanyProductDto,
  ) {
    return this.companyProducts.update(tenantContext, companyId, id, dto, viewerEmail);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove o vínculo produto↔empresa" })
  remove(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("companyId") companyId: string | undefined,
    @Param("id") id: string,
  ) {
    return this.companyProducts.remove(tenantContext, companyId, id, viewerEmail);
  }
}
