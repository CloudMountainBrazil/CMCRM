import { Body, Controller, Get, Inject, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { AiGovernanceGuard } from "../permissions/ai-governance.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { BillingService } from "./billing.service.js";
import { AiBillingCardService } from "./ai-billing-card.service.js";
import { RunAiProxyTestDto } from "./dto/run-ai-proxy-test.dto.js";

/**
 * `billing` (doc 10 §3 Fase 12) — governança de custo/token de IA centralizada no CMSaaS
 * (ADR 0011 §6). `GET /billing/ai-governance` é leitura (mesmo padrão de `JwtAuthGuard`
 * isolado das demais telas informativas); `POST /billing/ai-proxy-test` dispara uma chamada
 * REAL, com custo real, restrita a `OrgAdminGuard` (mesmo padrão de `PATCH /organizations/
 * me/approval-settings`, Fase 9 — ação administrativa sensível, não uma leitura).
 */
@ApiTags("billing")
@Controller("billing")
export class BillingController {
  constructor(
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(AiBillingCardService) private readonly aiBillingCard: AiBillingCardService,
  ) {}

  /**
   * Fase 3 (doc 14 §2, escopo 1 / decisão D02) — card de billing de IA: faturado-plataforma e
   * estimado-chave-própria lado a lado, com a proveniência do custo (provedor/modelo/preço
   * conferido ou estimado) e a barra de orçamento.
   *
   * `AiGovernanceGuard` (não `OrgAdminGuard`): é leitura da mesma área de IA que a tela de
   * governança já expõe a quem tem a capacidade `ai.governance`, e o card não revela credencial
   * nenhuma. As ESCRITAS de credencial é que exigem admin (D03).
   */
  @Get("ai-card")
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Card de billing de IA (D02): faturado-plataforma (CMSaaS) + estimado-chave-propria (ai_runs, INCLUINDO as execucoes sistema:* da Fase 2), total, orcamento e proveniencia do custo",
  })
  getAiCard(@TenantCtx() tenantContext: TenantContext) {
    return this.aiBillingCard.getCard(tenantContext);
  }

  @Get("ai-governance")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Status real da governança de custo de IA centralizada no CMSaaS (módulo ia_kb, plano, ciclo de billing real)",
  })
  getAiGovernanceStatus() {
    return this.billing.getAiGovernanceStatus();
  }

  @Post("ai-proxy-test")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Dispara uma chamada de IA real, roteada e bilhetada pelo CMSaaS (ADR 0011 §6) — prova ponta a ponta a governança de custo/token",
  })
  runAiProxyTest(@Body() dto: RunAiProxyTestDto) {
    return this.billing.runAiProxyTest(dto);
  }
}
