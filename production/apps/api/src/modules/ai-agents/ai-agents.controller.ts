import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { AiGovernanceGuard } from "../permissions/ai-governance.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AiAgentsService } from "./ai-agents.service.js";
import { AiCredentialsService } from "./ai-credentials.service.js";
import { UpsertAiCredentialDto } from "./dto/upsert-ai-credential.dto.js";
import { RunAgentDto } from "./dto/run-agent.dto.js";
import { UpdateAgentSettingsDto } from "./dto/update-agent-settings.dto.js";
import { UpdateOrgAiSettingsDto } from "./dto/update-org-ai-settings.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("ai-agents")
@Controller("ai")
export class AiAgentsController {
  constructor(
    @Inject(AiAgentsService) private readonly aiAgents: AiAgentsService,
    @Inject(AiCredentialsService) private readonly aiCredentials: AiCredentialsService,
  ) {}

  @Get("org-settings")
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Configuração real de IA da organização (doc 10 §3, '/app/admin/ai/credentials' e '/app/admin/ai/autonomy') — liga/desliga, orçamento, BYO key (mascarada)",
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

  /**
   * Fase 3 (doc 14 §2, escopo 1 / decisões D01+D03) — credenciais de IA por provedor.
   *
   * A leitura exige `AiGovernanceGuard` (mesma porta da tela de IA) e **toda escrita exige
   * `OrgAdminGuard`**, que é literalmente o "só admin" de D03. Nenhum endpoint aqui devolve a
   * chave: `AiCredentialsService` só expõe `configured`/`maskedHint`/estado do teste, e o
   * `audit_log` é escrito pelo trigger da migration 0040 (com o ciphertext removido da trilha),
   * não por um INSERT manual que um caminho novo possa esquecer.
   */
  @Get("credentials")
  @UseGuards(JwtAuthGuard, AiGovernanceGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Credenciais de IA da organização — SEMPRE os 3 provedores (D01), chave nunca retornada (D03), com estado do último teste real e a verificação do adaptador",
  })
  listCredentials(@TenantCtx() tenantContext: TenantContext) {
    return this.aiCredentials.list(tenantContext);
  }

  @Put("credentials/:provider")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cadastra/troca a chave de UM provedor sem afetar os outros (D01) — write-only, entra como não testada",
  })
  upsertCredential(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("provider") provider: string,
    @Body() dto: UpsertAiCredentialDto,
  ) {
    return this.aiCredentials.upsert(tenantContext, viewerEmail, provider, dto.apiKey);
  }

  @Delete("credentials/:provider")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove a credencial de um provedor (D03, registrado em audit_log)" })
  removeCredential(@TenantCtx() tenantContext: TenantContext, @Param("provider") provider: string) {
    return this.aiCredentials.remove(tenantContext, provider);
  }

  @Post("credentials/:provider/test")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Testar conexão REAL com o provedor (D03): autenticação sem custo + chamada mínima de geração; grava o resultado inclusive quando reprova",
  })
  testCredential(@TenantCtx() tenantContext: TenantContext, @Param("provider") provider: string) {
    return this.aiCredentials.test(tenantContext, provider);
  }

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
