import { Controller, Get, HttpCode, Inject, Logger, Post, Query, Req, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { withScheduler, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { extractInboundMessages } from "./whatsapp/webhook-payload.js";
import { WhatsappTemporalClientService } from "./whatsapp/temporal-client.service.js";
import { verifyWhatsappSignature } from "./whatsapp/verify-signature.js";
import { timingSafeEqual } from "node:crypto";

type RawBodyRequest = FastifyRequest & { rawBody?: Buffer };

/**
 * Webhook real do WhatsApp Cloud API (doc 09 §3 "webhook", ADR 0007 §4.1) — porta de
 * `prototype/packages/spike-07-whatsapp/src/webhook/server.ts` para dentro de `apps/api`,
 * adaptado ao adapter Fastify de produção (o spike usava Express standalone). Sem
 * `JwtAuthGuard`: a Meta não manda token OIDC, a autenticação real deste endpoint é a
 * assinatura HMAC (POST) e o verify_token (GET) — não confundir com os endpoints de negócio
 * abaixo. `@ApiExcludeController`: não é um endpoint de produto, não deve aparecer no
 * Swagger consumido por `packages/contracts`.
 */
/** Comparacao constant-time do verify_token do handshake GET, mesmo padrao ja usado no POST (verify-signature.ts). */
function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

@ApiExcludeController()
@Controller("communications/webhook")
export class CommunicationsWebhookController {
  private readonly logger = new Logger(CommunicationsWebhookController.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(WhatsappTemporalClientService)
    private readonly temporalClient: WhatsappTemporalClientService,
  ) {}

  /** Handshake de verificação (doc 09 §3): Meta chama isto UMA vez ao cadastrar a URL do webhook no App Dashboard. */
  @Get()
  @HttpCode(200)
  verify(
    @Query("hub.mode") mode: string,
    @Query("hub.verify_token") token: string,
    @Query("hub.challenge") challenge: string,
    @Res() reply: FastifyReply,
  ) {
    const expected = process.env.META_WEBHOOK_VERIFY_TOKEN;
    const tokenMatches =
      Boolean(expected) && Boolean(token) && timingSafeEqualStrings(token, expected as string);
    if (expected && mode === "subscribe" && tokenMatches) {
      this.logger.log("verificação de handshake do webhook aceita");
      reply.status(200).send(challenge);
      return;
    }
    this.logger.warn(
      "verificação de handshake do webhook rejeitada (verify_token não bate ou META_WEBHOOK_VERIFY_TOKEN ausente)",
    );
    reply.status(403).send();
  }

  /**
   * Recebimento real de evento (doc 09 §3). Verificação HMAC real (ADR 0007 §4.1) antes de
   * qualquer processamento — sem `META_APP_SECRET` real em env, todo POST é rejeitado (nunca
   * processado como se fosse confiável). Responde rápido (só resolve o tenant por
   * `phone_number_id`, sem esperar a persistência) e delega o trabalho pesado ao Temporal
   * (doc 10 §3 "webhook deve responder rápido ao Meta").
   */
  @Post()
  @HttpCode(200)
  async receive(@Req() request: RawBodyRequest, @Res() reply: FastifyReply) {
    const appSecret = process.env.META_APP_SECRET;
    const rawBody = request.rawBody;
    const signatureHeader = request.headers["x-hub-signature-256"] as string | undefined;
    if (
      !appSecret ||
      !rawBody ||
      !verifyWhatsappSignature(appSecret, rawBody.toString("utf8"), signatureHeader)
    ) {
      this.logger.warn("assinatura HMAC inválida (ou META_APP_SECRET ausente) — request rejeitado");
      reply.status(401).send();
      return;
    }

    const messages = extractInboundMessages(request.body);
    for (const message of messages) {
      const organization = await withScheduler(this.db, (trx) =>
        trx
          .selectFrom("organizations")
          .select("id")
          .where("whatsapp_phone_number_id", "=", message.phoneNumberId)
          .executeTakeFirst(),
      );
      if (!organization) {
        this.logger.warn(
          `mensagem inbound para phone_number_id=${message.phoneNumberId} sem organização configurada (whatsapp_phone_number_id) — descartada`,
        );
        continue;
      }
      await this.temporalClient.startIngestWorkflow({
        organizationId: organization.id,
        waId: message.waId,
        contactName: message.contactName,
        waMessageId: message.waMessageId,
        body: message.body,
        occurredAt: message.timestamp,
      });
    }

    reply.status(200).send();
  }
}
