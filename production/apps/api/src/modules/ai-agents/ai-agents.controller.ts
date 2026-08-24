import { Body, Controller, Get, Inject, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { AiGovernanceGuard } from "../permissions/ai-governance.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AiAgentsService } from "./ai-agents.service.js";
import { RunAgentDto } from "./dto/run-agent.dto.js";
import { UpdateAgentSettingsDto } from "./dto/update-agent-settings.dto.js";
import { UpdateOrgAiSettingsDto } from "./dto/update-org-ai-settings.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("ai-agents")
@Controller("ai")
export class AiAgentsController {
  constructor(@Inject(AiAgentsService) private readonly aiAgents: AiAgentsService) {}

  @Get("org-settings")
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Configuração real de IA da organização (doc 10 §3, '/app/admin/ai/usage' e '/app/admin/ai/autonomy') — liga/desliga, orçamento, BYO key (mascarada)",
  })
  getOrgSettings(@TenantCtx() tenantContext: TenantContext) {
    return this.aiAgents.getOrgSettings(tenantContext);
  }

  @Patch("org-settings")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita configuração real de IA — só o Administrador da Organização (mesmo padrão de commercial-rules, Fase 9)",
  })
  updateOrgSettings(
    @TenantCtx() tenantContext: TenantContext,
    @Body() dto: UpdateOrgAiSettingsDto,
  ) {
    return this.aiAgents.updateOrgSettings(tenantContext, dto);
  }

  // Fase 4 do doc 14 (D11/D17) — os endpoints de credenciais de IA por provedor
  // (`GET/PUT/DELETE /ai/credentials/:provider`, `POST /ai/credentials/:provider/test`) foram
  // REMOVIDOS. Nenhuma tela do CMCRM os consumia (a rota web `/admin/ai/credentials` já era um
  // redirect para `/admin/ai/usage` desde antes desta fase), e o caminho que eles alimentavam —
  // `ai_credentials` — não tem mais consumidor real: todo agente passa pelo ai-proxy do CMSaaS.
  // Quem quiser usar chave própria a cadastra lá, em Subscrição.

  @Get("agents")
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Catálogo real dos 8 agentes (7 da Release 1, doc 01 §10.2 + Inteligência de Conta, doc 12 Fase 16) + configuração por organização (doc 10 §3, '/app/admin/ai/autonomy'/'/app/admin/ai/skills')",
  })
  listAgents(@TenantCtx() tenantContext: TenantContext) {
    return this.aiAgents.listAgents(tenantContext);
  }

  @Patch("agents/:agentKey/settings")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Habilita/desabilita agente e/ou muda o nível de autonomia — só o Administrador da Organização",
  })
  updateAgentSettings(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("agentKey") agentKey: string,
    @Body() dto: UpdateAgentSettingsDto,
  ) {
    return this.aiAgents.updateAgentSettings(tenantContext, viewerEmail, agentKey, dto);
  }

  @Post("agents/:agentKey/run")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Dispara execução real do agente (doc 10 §3, critério central da fase) — lê dado real do alvo, chama o provider de IA de verdade (via Activity do Temporal). mode='dry_run' nunca cria aprovação/efeito real, só trace.",
  })
  run(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("agentKey") agentKey: string,
    @Body() dto: RunAgentDto,
  ) {
    return this.aiAgents.run(tenantContext, viewerEmail, agentKey, dto);
  }
}
