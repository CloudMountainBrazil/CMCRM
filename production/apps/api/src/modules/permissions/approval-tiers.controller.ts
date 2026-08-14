import { Body, Controller, Get, Inject, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "./org-admin.guard.js";
import { ApprovalTiersService } from "./approval-tiers.service.js";
import { ReplaceApprovalTiersDto } from "./dto/replace-approval-tiers.dto.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5) — alçadas de aprovação como DADO editável.
 *
 * Leitura é liberada a qualquer membro autenticado de propósito: saber "descontos acima de X%
 * precisam de aprovação de Y" é regra comercial que o executivo de vendas precisa ver **antes**
 * de montar a proposta — esconder isso só produz proposta refeita. A escrita é `OrgAdminGuard`.
 *
 * `PUT` (substituição completa) e não `PATCH` por faixa: as faixas formam uma escada contígua e
 * validá-la exige olhar o conjunto. Editar uma faixa isolada permitiria estados intermediários
 * inválidos (vão entre faixas, sobreposição) que a validação de conjunto recusa.
 */
@ApiTags("approval-tiers")
@Controller("approval-tiers")
export class ApprovalTiersController {
  constructor(@Inject(ApprovalTiersService) private readonly tiers: ApprovalTiersService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Faixas de alçada da organização (percentual, aprovador exigido, prazo) — substitui o teto único de desconto",
  })
  list(@TenantCtx() tenantContext: TenantContext) {
    return this.tiers.list(tenantContext);
  }

  @Put()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Substitui a escada de alçadas inteira (validada como conjunto: contígua, sem vão nem sobreposição, aprovador real por faixa)",
  })
  replace(@TenantCtx() tenantContext: TenantContext, @Body() dto: ReplaceApprovalTiersDto) {
    return this.tiers.replace(tenantContext, dto.tiers);
  }
}
