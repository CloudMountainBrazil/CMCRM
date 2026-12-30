import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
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
import { readFieldsAndUpload } from "../shared/multipart-upload.js";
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
      "Todas as threads de mensageria Comercial↔CMPCP visíveis ao viewer, mais recente primeiro",
  })
  listThreads(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.messaging.listThreads(tenantContext, viewerEmail);
  }

  @Get("opportunities/:opportunityId/messages")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Thread de mensageria Comercial↔CMPCP desta oportunidade, em ordem cronológica",
  })
  getMessages(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
  ) {
    return this.messaging.getMessages(tenantContext, viewerEmail, opportunityId);
  }

  /**
   * O texto vai no CORPO (multipart, ao lado do anexo opcional, ou JSON `{ "body": ... }`), nunca
   * no endereço: a linha do pedido é repetida no registro de erros dos intermediários (R11-07).
   * Qualquer query é recusada, sem ecoar o que veio, antes de ler o corpo.
   * `OpportunityMessagingService` recusa (400) quando não vem texto nem arquivo.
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
    @Body() json?: unknown,
  ) {
    if (Object.keys((request.query ?? {}) as object).length > 0) {
      throw new BadRequestException(
        "o texto da mensagem vai no corpo do pedido; atualize a página e envie de novo",
      );
    }
    let body: string | undefined;
    let file;
    if (request.isMultipart?.()) {
      const lido = await readFieldsAndUpload(
        request,
        this.db,
        tenantContext,
        ["body"],
        "documento",
      );
      body = lido.fields.body;
      file = lido.upload;
    } else {
      const texto = (json as { body?: unknown } | null | undefined)?.body;
      body = typeof texto === "string" ? texto : undefined;
    }
    return this.messaging.sendComercialMessage(tenantContext, viewerEmail, opportunityId, {
      body,
      file,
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
