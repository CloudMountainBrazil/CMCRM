import { Controller, Get, Inject, Param, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { ValueTrailService } from "./value-trail.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("value-trail")
@Controller("value-trail")
export class ValueTrailController {
  constructor(@Inject(ValueTrailService) private readonly trilha: ValueTrailService) {}

  @Get("opportunities/:opportunityId")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "A trilha de valor de uma oportunidade (D21): de quanto para quanto, por quem e de onde",
  })
  listar(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
    @Query("limit") limit?: string,
  ) {
    const limite = Number.parseInt(limit ?? "", 10);
    return this.trilha.listarDaOportunidade(
      tenantContext,
      opportunityId,
      Number.isFinite(limite) ? limite : 50,
      viewerEmail,
    );
  }

  @Get("kpi")
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      "KPI de estimativa contra realidade (D21), por etapa e por vendedor, na janela pedida em dias",
  })
  @ApiBearerAuth()
  kpi(@TenantCtx() tenantContext: TenantContext, @Query("days") days?: string) {
    const dias = Number.parseInt(days ?? "", 10);
    // 180 dias por padrão: o ciclo de venda deste produto é medido em meses, e uma janela de 30
    // dias devolveria "nenhum par medido" na maioria das instalações — o que pareceria defeito.
    const janela = Number.isFinite(dias) && dias > 0 && dias <= 1095 ? dias : 180;
    const desde = new Date(Date.now() - janela * 24 * 60 * 60 * 1000).toISOString();
    return this.trilha.kpi(tenantContext, desde);
  }
}
