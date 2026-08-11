import { Body, Controller, Get, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CopilotRateLimitGuard } from "./copilot-rate-limit.guard.js";
import { CopilotService } from "./copilot.service.js";
import { CreateCopilotConversationDto } from "./dto/create-copilot-conversation.dto.js";
import { SendCopilotMessageDto } from "./dto/send-copilot-message.dto.js";

/** doc 12 §3 Fase 20 (copiloto flutuante) — @Inject() explícito em todo construtor Nest (doc 10 §6 item 1). */
@ApiTags("copilot")
@Controller("copilot")
export class CopilotController {
  constructor(@Inject(CopilotService) private readonly copilot: CopilotService) {}

  @Post("conversations")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria uma conversa real do copiloto — dono é sempre o viewer autenticado (doc 12 §3 Fase 20).",
  })
  createConversation(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateCopilotConversationDto,
  ) {
    return this.copilot.createConversation(tenantContext, viewerEmail, dto);
  }

  @Get("conversations")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista as conversas reais do viewer autenticado — histórico pessoal, nunca de outro usuário.",
  })
  listConversations(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.copilot.listConversations(tenantContext, viewerEmail);
  }

  @Get("conversations/:id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Detalhe de uma conversa real (mensagens ordenadas) — 404 se não existir ou não for do viewer.",
  })
  getConversation(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.copilot.getConversation(tenantContext, viewerEmail, id);
  }

  @Post("conversations/:id/messages")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard, CopilotRateLimitGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Envia um novo turno real do usuário e dispara o agente `copiloto` pelo mesmo pipeline de orçamento/Temporal dos demais agentes.",
    description:
      "Achado de segurança real (revisão independente, Fase 20): sem `CopilotRateLimitGuard`, nada limitava quantas mensagens/execuções de IA um usuário disparava por minuto.",
  })
  sendMessage(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: SendCopilotMessageDto,
  ) {
    return this.copilot.sendMessage(tenantContext, viewerEmail, id, dto.content);
  }

  @Get("runs/:runId")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Acompanha (polling) o status real de um turno disparado — quando concluído, a mensagem do assistente já está em `GET /copilot/conversations/:id`.",
  })
  getRunStatus(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("runId") runId: string,
  ) {
    return this.copilot.getRunStatus(tenantContext, viewerEmail, runId);
  }
}
