import { Body, Controller, Get, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { AiGovernanceGuard } from "../permissions/ai-governance.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AiAutonomyService } from "./ai-autonomy.service.js";
import { AiAutomaticActionService } from "./automatic-action.service.js";
import { DecidePromotionDto } from "./dto/decide-promotion.dto.js";
import { ExecuteAutomaticActionDto } from "./dto/execute-automatic-action.dto.js";

/**
 * Fase 0 do doc 20 — a superfície do instrumento de autonomia, servida sob `/ai/autonomy` e
 * consumida pela tela `/app/admin/ai/autonomy`.
 *
 * Dois níveis de permissão, pelo mesmo critério do resto do módulo de IA: LER exige governança
 * de IA (`AiGovernanceGuard`) **e**, dentro do serviço, a mesma permissão da tela de Relatórios
 * — porque a medição consolida a organização inteira sem recorte por dono (achado M5 da revisão
 * de segurança da Fase 5, o mesmo motivo pelo qual `ORG_WIDE_TOOLS` existe). DECIDIR exige
 * `OrgAdminGuard`, igual a todo o resto que muda o comportamento da IA da organização.
 */
@ApiTags("ai-autonomy")
@Controller("ai/autonomy")
export class AiAutonomyController {
  constructor(
    @Inject(AiAutonomyService) private readonly autonomy: AiAutonomyService,
    @Inject(AiAutomaticActionService) private readonly automatic: AiAutomaticActionService,
  ) {}

  @Get("acceptance")
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Taxa de aceite real por actionType — aprovados / (aprovados + rejeitados), com pendentes contados à parte (doc 20 §3 achado A04)",
  })
  getAcceptance(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.autonomy.getAcceptance(tenantContext, viewerEmail);
  }

  @Get("eligibility")
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Auditoria de elegibilidade por actionType — se o desfazer reverte DE FATO, com o motivo e os números reais do ai_action_undo_log (D05)",
  })
  getEligibility(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.autonomy.getEligibility(tenantContext, viewerEmail);
  }

  @Get("proposals")
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Propostas de promoção que o sistema faz ao dono (D03) — o limiar, quem passou, e o que falta para quem não passou",
  })
  listProposals(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.autonomy.listProposals(tenantContext, viewerEmail);
  }

  @Post("promotions/:actionType")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Decisão do dono sobre uma proposta de promoção (D03) — aprova ou recusa; o sistema aplica em ai_agent_settings e nunca promove sozinho",
  })
  decide(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("actionType") actionType: string,
    @Body() dto: DecidePromotionDto,
  ) {
    return this.autonomy.decide(tenantContext, viewerEmail, actionType, dto);
  }

  /**
   * O contrato de ação automática, exercitável de verdade (entregável 4). Guardado por
   * `OrgAdminGuard` porque hoje o único chamador é humano: o gatilho real vem do worker, e
   * abrir o canal worker→API é trabalho da Fase 1 — declarar isso aqui é preferível a criar
   * agora uma autenticação de serviço que ninguém usaria nesta fase.
   */
  @Post("automatic-executions")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Executa uma ação SEM aprovação, sob o contrato da Fase 0: só actionType promovido pelo dono, com origem/agente/ai_run_id gravados e entrada de desfazer CONFIRMADA — sem ela, a ação é revertida e a chamada falha",
  })
  executeAutomatic(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: ExecuteAutomaticActionDto,
  ) {
    return this.automatic.execute(tenantContext, viewerEmail, dto);
  }
}
