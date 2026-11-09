import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CommunicationsService } from "./communications.service.js";
import { CreateCommunicationDto } from "./dto/create-communication.dto.js";
import { SendMessageDto } from "./dto/send-message.dto.js";
import { UpdateCommunicationDto } from "./dto/update-communication.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("communications")
@Controller("communications")
export class CommunicationsController {
  constructor(
    @Inject(CommunicationsService) private readonly communications: CommunicationsService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Lista a fila de comunicações real visível ao perfil do usuário" })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("status") status?: string,
    @Query("companyId") companyId?: string,
    @Query("opportunityId") opportunityId?: string,
    // Fase 12 ampliada (09/08/2026): busca real (assunto/contato/corpo) para a tela de
    // e-mail estilo Outlook — consulta no banco (ILIKE), nunca filtro em memória sobre a
    // página já paginada (doc 10 §3).
    @Query("search") search?: string,
  ) {
    return this.communications.list(tenantContext, viewerEmail, {
      status,
      companyId,
      opportunityId,
      search,
    });
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Abre uma thread nova de e-mail e envia a primeira mensagem pela conexão pessoal de quem está enviando",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateCommunicationDto,
  ) {
    return this.communications.create(tenantContext, viewerEmail, dto);
  }

  /**
   * ⚠ Declarado ANTES de `@Get(":id")` de propósito. O Fastify/Nest casa rota na ordem de
   * declaração: se este método viesse depois, `GET /communications/contact-map` entraria em
   * `findById` com `id="contact-map"` e a resposta seria um 404 de comunicação inexistente,
   * que é um sintoma que não aponta para a causa.
   */
  @Get("contact-map")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Mapa de contato: respostas recebidas por dia da semana e hora, no fuso da organização",
  })
  contactMap(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.communications.getContactMap(tenantContext, viewerEmail);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Comunicação real por id (404 se fora do escopo de visibilidade do perfil)",
  })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.communications.findById(tenantContext, viewerEmail, id);
  }

  @Get(":id/messages")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Mensagens reais da thread, em ordem cronológica" })
  listMessages(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.communications.listMessages(tenantContext, viewerEmail, id);
  }

  @Get("messages/:messageId/attachments/:attachmentId")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Baixa o conteúdo real do anexo — bloqueado (400) se ainda não escaneado, infectado, ou falha no scan",
  })
  async getAttachmentContent(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("messageId") messageId: string,
    @Param("attachmentId") attachmentId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { fileName, contentType, data } = await this.communications.getAttachmentContent(
      tenantContext,
      viewerEmail,
      messageId,
      attachmentId,
    );
    reply.header("Content-Type", contentType);
    reply.header("Content-Disposition", `attachment; filename="${encodeURIComponent(fileName)}"`);
    // Achado LOW da revisão de segurança: `contentType` vem declarado pelo remetente externo
    // (nunca revalidado por magic-bytes) — `nosniff` impede o navegador de tentar reinterpretar
    // o conteúdo como algo diferente do declarado (defesa em profundidade; `Content-Disposition:
    // attachment` já força download em vez de renderização inline).
    reply.header("X-Content-Type-Options", "nosniff");
    return data;
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Edita status/vínculos/responsável da comunicação" })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateCommunicationDto,
  ) {
    return this.communications.update(tenantContext, viewerEmail, id, dto);
  }

  @Patch(":id/claim")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Assume a conversa real (atribui a si mesmo, move para em_atendimento)",
  })
  claim(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.communications.claim(tenantContext, viewerEmail, id);
  }

  @Post(":id/messages")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Envia mensagem real (e-mail) ou registra nota interna" })
  sendMessage(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.communications.sendMessage(tenantContext, viewerEmail, id, dto);
  }
}
