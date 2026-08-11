import { Body, Controller, Delete, Get, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { SalesTargetWriteGuard } from "../permissions/sales-target-write.guard.js";
import { CreateSalesTargetDto } from "./dto/create-sales-target.dto.js";
import { SalesTargetsService } from "./sales-targets.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("sales-targets")
@Controller("sales-targets")
export class SalesTargetsController {
  constructor(@Inject(SalesTargetsService) private readonly salesTargets: SalesTargetsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista metas de vendas reais visíveis ao perfil do usuário (Gestor: só o próprio time; vendedor: só a própria)",
  })
  list(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.salesTargets.list(tenantContext, viewerEmail);
  }

  @Post()
  @UseGuards(JwtAuthGuard, SalesTargetWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cadastra meta de vendas real (vendedor OU equipe, período livre) — restrito a Administrador/Executivo Comercial",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateSalesTargetDto,
  ) {
    return this.salesTargets.create(tenantContext, viewerEmail, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, SalesTargetWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Remove meta de vendas real — restrito a Administrador/Executivo Comercial",
  })
  remove(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.salesTargets.remove(tenantContext, viewerEmail, id);
  }
}
