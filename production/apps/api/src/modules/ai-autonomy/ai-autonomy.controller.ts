import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from "@nestjs/swagger";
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
import { WorkerAutomaticExecutionDto } from "./dto/worker-automatic-execution.dto.js";
import { WorkerSecretGuard } from "./worker-secret.guard.js";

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
   * O contrato de ação automática, exercitável de verdade (entregável 4 da Fase 0). Guardado
   * por `OrgAdminGuard`: este é o caminho HUMANO, em que um administrador exercita o contrato a
   * partir da tela. O gatilho real do produto é a rota interna abaixo, aberta na Fase 1.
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
  /**
   * Fase 1 do doc 20, entregável 1 — **o gatilho**. Chamada pelo worker do Temporal no ponto em
   * que a proposta de um agente viraria uma aprovação.
   *
   * Responde `aprovacao` ou `automatico`, e é essa forma — e não um 403 — que faz o worker ter
   * UM caminho só: perguntar, e agir conforme a resposta. Usar exceção como controle de fluxo
   * aqui produziria um log de erro por proposta não promovida, que é o caso comum e correto.
   *
   * Nada é executado sem passar pelas quatro exigências do contrato: `AiAutomaticActionService`
   * reavalia D02, D05 e a promoção do dono ANTES de qualquer efeito, e confirma a entrada de
   * desfazer de cada efeito DEPOIS. Este endpoint não é um atalho para elas — é só quem as
   * torna alcançáveis de fora do processo da API.
   *
   * `@ApiExcludeEndpoint()`: não é endpoint de produto, mesmo padrão dos webhooks de
   * integração.
   */
  /** O worker prova o canal interno (endereço, certificado e segredo) sem efeito nenhum. */
  @Post("internal/ping")
  @HttpCode(204)
  @UseGuards(WorkerSecretGuard)
  @ApiExcludeEndpoint()
  pingDoWorker(): void {}

  @Post("internal/automatic-executions")
  // 200, e não o 201 padrão do Nest para POST: esta rota RESPONDE uma decisão
  // (`aprovacao`/`automatico`), e nem sempre cria alguma coisa.
  @HttpCode(200)
  @UseGuards(WorkerSecretGuard)
  @ApiExcludeEndpoint()
  async executeForWorker(@Body() dto: WorkerAutomaticExecutionDto) {
    const tenantContext = { organizationId: dto.organizationId };
    const mode = await this.automatic.resolveExecutionMode(tenantContext, dto.actionType);
    if (mode !== "automatico") {
      return {
        mode: "aprovacao" as const,
        reason:
          "este tipo de ação não está promovido para automático nesta organização, ou não é elegível (D02/D05)",
      };
    }
    const result = await this.automatic.executeForWorker(dto.organizationId, {
      actionType: dto.actionType,
      agentKey: dto.agentKey,
      actionArgs: dto.actionArgs,
      targetType: dto.targetType ?? null,
      targetId: dto.targetId ?? null,
      aiRunId: dto.aiRunId,
      communicationId: dto.communicationId ?? null,
    });
    return {
      mode: "automatico" as const,
      result: {
        entityTable: result.entityTable,
        entityId: result.entityId,
        undoLogId: result.undoLogId,
        effects: result.effects,
        output: result.output,
      },
    };
  }
}
