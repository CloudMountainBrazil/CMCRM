import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  Sse,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Observable } from "rxjs";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database, TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { WorkerSecretGuard } from "../ai-autonomy/worker-secret.guard.js";
import { readUploads } from "../shared/multipart-upload.js";
import { OpportunityMessagingService } from "./opportunity-messaging.service.js";

/**
 * F5 — mensageria interna Comercial↔PreSales, thread por oportunidade. `JwtAuthGuard` para
 * autenticar, `BusinessWriteGuard` no envio (mesmo padrão de `PresalesController`); a
 * autorização real (o viewer enxerga esta oportunidade) é conferida dentro do serviço, via
 * `OpportunitiesService.findById`, antes de ler/escrever qualquer coisa.
 */
@ApiTags("opportunity-messaging")
@Controller("opportunity-messaging")
export class OpportunityMessagingController {
  constructor(
    @Inject(OpportunityMessagingService) private readonly messaging: OpportunityMessagingService,
    // Só para ler o limite de upload por organização dentro de `readUploads` (mesmo padrão de
    // `DocumentsController`).
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
  ) {}

  /**
   * Inbox agregada de "Mensagens" (`MessagesPage.tsx`) desde que a integração WhatsApp Cloud
   * API foi descontinuada — TODAS as threads com atividade que o viewer enxerga, não só as
   * pendentes de resposta do Comercial (essas alimentam o Meu Dia, `listPendingForToday`).
   */
  @Get("threads")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Todas as threads de mensageria Comercial↔PreSales visíveis ao viewer, mais recente primeiro",
  })
  listThreads(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.messaging.listThreads(tenantContext, viewerEmail);
  }

  @Get("opportunities/:opportunityId/messages")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Thread de mensageria Comercial↔PreSales desta oportunidade, em ordem cronológica",
  })
  getMessages(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
  ) {
    return this.messaging.getMessages(tenantContext, viewerEmail, opportunityId);
  }

  /**
   * Multipart com campo de arquivo OPCIONAL (0 ou 1) — `body` vem como query string, mesmo
   * padrão de `companyId`/`opportunityId` em `DocumentsController.upload` (evita iterar
   * `request.parts()` misturando texto e arquivo). `allowEmpty: true` porque o anexo aqui não é
   * obrigatório (texto sozinho já é mensagem válida) — `OpportunityMessagingService` recusa
   * (400) só quando NENHUM dos dois veio.
   */
  @Post("opportunities/:opportunityId/messages")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Envia mensagem do lado Comercial (texto e/ou anexo); dispara scan ClamAV do anexo",
  })
  async sendMessage(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
    @Req() request: FastifyRequest,
    @Query("body") body?: string,
  ) {
    const uploads = await readUploads(request, this.db, tenantContext, {
      profile: "documento",
      maxFiles: 1,
      allowEmpty: true,
    });
    return this.messaging.sendComercialMessage(tenantContext, viewerEmail, opportunityId, {
      body,
      file: uploads[0],
    });
  }

  @Get("messages/:messageId/attachments/:attachmentId")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Baixa o conteúdo real do anexo — bloqueado (400) se ainda não escaneado, infectado, ou falha no scan",
  })
  async getAttachment(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("messageId") messageId: string,
    @Param("attachmentId") attachmentId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { fileName, contentType, data } = await this.messaging.getAttachmentContent(
      tenantContext,
      viewerEmail,
      messageId,
      attachmentId,
    );
    reply.header("Content-Type", contentType);
    reply.header("Content-Disposition", `attachment; filename="${encodeURIComponent(fileName)}"`);
    reply.header("X-Content-Type-Options", "nosniff");
    return data;
  }

  /**
   * SSE — um sinal por mensagem nova (dos dois lados), mais heartbeat a cada 20s. Mesmo padrão
   * de `PresalesController.stream`/`PresalesService.streamOportunidade`.
   */
  @Sse("opportunities/:opportunityId/stream")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Canal de push (SSE) desta thread: um sinal por mensagem nova, mais heartbeat a cada 20s",
  })
  stream(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
  ): Promise<Observable<{ data: unknown }>> {
    return this.messaging.streamOpportunity(tenantContext, viewerEmail, opportunityId);
  }

  /**
   * Canal interno worker→API (mesmo padrão de `PresalesController.notificarInterno`,
   * `WorkerSecretGuard`, segredo compartilhado em tempo constante — reusado, não
   * reimplementado): `messageAttachmentScanWorkflow`, no worker do Temporal, chama isto depois
   * de persistir o veredito do scan, porque o worker não tem acesso ao `EventEmitter2` da API
   * que alimenta o SSE. Achado real da validação ponta a ponta desta fase: sem esta ponte, o
   * anexo terminava o scan e a tela ficava presa em "verificando…" até um reload manual.
   */
  @Post("internal/attachment-scanned")
  @UseGuards(WorkerSecretGuard)
  @ApiExcludeEndpoint()
  notifyAttachmentScanned(
    @Body() body: { organizationId: string; opportunityId: string; attachmentId: string },
  ): { ok: true } {
    this.messaging.notifyMessageCreated(body.organizationId, body.opportunityId);
    return { ok: true };
  }
}
