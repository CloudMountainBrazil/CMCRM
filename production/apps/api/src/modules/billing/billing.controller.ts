import { Body, Controller, Get, Inject, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { BillingService } from "./billing.service.js";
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
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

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
