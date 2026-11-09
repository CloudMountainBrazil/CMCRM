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
import { CreateProductDto } from "./dto/create-product.dto.js";
import { UpdateProductDto } from "./dto/update-product.dto.js";
import { ProductsService } from "./products.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("products")
@Controller("products")
export class ProductsController {
  constructor(@Inject(ProductsService) private readonly products: ProductsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Lista o catálogo de produtos real da organização, opcionalmente filtrado por status",
  })
  list(@TenantCtx() tenantContext: TenantContext, @Query("status") status?: string) {
    return this.products.list(tenantContext, status);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Produto real por id" })
  findById(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.products.findById(tenantContext, id);
  }

  @Get(":id/usage")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "U-CRMB-05 (CMCRM-060): em quantas propostas este produto está referenciado — a tela de edição chama antes de confirmar a remoção, para avisar que o vínculo (não o item) desaparece.",
  })
  usage(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.products.usage(tenantContext, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria produto real no catálogo. Restrito a perfis com permissão de escrita (403 real para Visualizador).",
  })
  create(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreateProductDto) {
    return this.products.create(tenantContext, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Edita produto real do catálogo." })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.products.update(tenantContext, id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Remove produto real do catálogo. Propostas já criadas preservam sua própria cópia dos dados do item.",
  })
  remove(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.products.remove(tenantContext, id);
  }
}
