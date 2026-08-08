import { Body, Controller, Get, Inject, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CommunicationsService } from "./communications.service.js";
import { SendMessageDto } from "./dto/send-message.dto.js";
import { UpdateCommunicationDto } from "./dto/update-communication.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("communications")
@Controller("communications")
export class CommunicationsController {
  constructor(@Inject(CommunicationsService) private readonly communications: CommunicationsService) {}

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
  ) {
    return this.communications.list(tenantContext, viewerEmail, { status, companyId, opportunityId });
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Comunicação real por id (404 se fora do escopo de visibilidade do perfil)" })
  findById(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string, @Param("id") id: string) {
    return this.communications.findById(tenantContext, viewerEmail, id);
  }

  @Get(":id/messages")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Mensagens reais da thread, em ordem cronológica" })
  listMessages(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string, @Param("id") id: string) {
    return this.communications.listMessages(tenantContext, viewerEmail, id);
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
  @ApiOperation({ summary: "Assume a conversa real (atribui a si mesmo, move para em_atendimento)" })
  claim(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string, @Param("id") id: string) {
    return this.communications.claim(tenantContext, viewerEmail, id);
  }

  @Post(":id/messages")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Envia mensagem real (WhatsApp Cloud API) ou registra nota interna" })
  sendMessage(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.communications.sendMessage(tenantContext, viewerEmail, id, dto);
  }
}
