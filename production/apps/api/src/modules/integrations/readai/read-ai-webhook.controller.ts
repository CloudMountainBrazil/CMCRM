import {
  BadRequestException,
  Controller,
  HttpCode,
  Inject,
  Logger,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import { sql, type Kysely } from "kysely";
import { withScheduler, withTenant, type Database } from "db";
import { KYSELY_DB } from "../../../db/db.module.js";
import { decryptSecret } from "../shared/token-crypto.js";
import { verifyReadaiSignature } from "./verify-readai-signature.js";
import { parseReadaiWebhookPayload } from "./read-ai-webhook-payload.js";
import { ReadAiTemporalClientService } from "./read-ai-temporal-client.service.js";

type RawBodyRequest = FastifyRequest & { rawBody?: Buffer };

/**
 * Fase 7 do doc 14 — webhook real do Read.ai (integração de reunião externa, análoga a
 * Fireflies/Otter). Mesmo desenho do webhook do WhatsApp
 * (`communications/communications-webhook.controller.ts`, o modelo mais próximo deste): rota
 * PÚBLICA (sem `JwtAuthGuard` — o Read.ai não manda token OIDC), resolve a organização ANTES de
 * existir contexto de tenant (`withScheduler`, mesmo mecanismo — só para a RESOLUÇÃO; toda
 * escrita real que segue usa `withTenant` com a organização já resolvida), verifica assinatura
 * HMAC antes de qualquer processamento, responde 200 rápido e delega o trabalho pesado
 * (matching + gatilho do agente `reunioes`) ao Temporal.
 *
 * Diferente do WhatsApp (que resolve o tenant por uma coluna indexada em `organizations`, motivo
 * técnico documentado em `integration-catalog.ts`), aqui o tenant é resolvido pelo `token` opaco
 * na própria URL (`integration_settings.config->>'webhookToken'`, gerado no primeiro configure
 * — ver `IntegrationCatalogService.configureGeneric`). Token inválido → 404 (nunca 401): não
 * revelar se aquele token já existiu para alguma organização.
 */
@ApiExcludeController()
@Controller("integrations/webhooks/read-ai")
export class ReadAiWebhookController {
  private readonly logger = new Logger(ReadAiWebhookController.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ReadAiTemporalClientService)
    private readonly temporalClient: ReadAiTemporalClientService,
  ) {}

  @Post(":token")
  @HttpCode(200)
  async receive(
    @Param("token") token: string,
    @Req() request: RawBodyRequest,
    @Res() reply: FastifyReply,
  ) {
    const resolved = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("integration_settings")
        .select(["organization_id as organizationId", "secret_ciphertext as secretCiphertext"])
        .where("integration_key", "=", "read_ai")
        .where(sql<string>`config ->> 'webhookToken'`, "=", token)
        .executeTakeFirst(),
    );

    if (!resolved) {
      this.logger.warn("webhook do Read.ai com token não reconhecido — descartado (404)");
      reply.status(404).send();
      return;
    }

    if (!resolved.secretCiphertext) {
      this.logger.warn(
        `organização ${resolved.organizationId} sem webhookSecret cadastrado para Read.ai — request rejeitado`,
      );
      reply.status(401).send();
      return;
    }

    let webhookSecret: string;
    try {
      const secrets = JSON.parse(decryptSecret(resolved.secretCiphertext)) as Record<
        string,
        unknown
      >;
      if (typeof secrets.webhookSecret !== "string" || secrets.webhookSecret.length === 0) {
        throw new Error("webhookSecret ausente no blob cifrado");
      }
      webhookSecret = secrets.webhookSecret;
    } catch (err) {
      this.logger.error(
        `falha ao decifrar webhookSecret da organização ${resolved.organizationId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      reply.status(401).send();
      return;
    }

    const rawBody = request.rawBody;
    const signatureHeader = request.headers["x-readai-signature"] as string | undefined;
    if (
      !rawBody ||
      !verifyReadaiSignature(webhookSecret, rawBody.toString("utf8"), signatureHeader)
    ) {
      this.logger.warn(
        `assinatura HMAC inválida (ou corpo bruto ausente) para organização ${resolved.organizationId} — request rejeitado`,
      );
      reply.status(401).send();
      return;
    }

    let payload;
    try {
      payload = parseReadaiWebhookPayload(request.body);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "corpo do webhook inválido",
      );
    }

    // Upsert idempotente por (organization_id, external_meeting_id) — migration 0058, unique
    // index. Reentrega do mesmo evento (prática comum de provedor de webhook) atualiza os
    // dados em vez de duplicar a linha.
    //
    // `withTenant`, não `withScheduler`, a partir daqui: a organização JÁ foi resolvida acima
    // (é exatamente o que `withScheduler` existe para fazer — descobrir o tenant antes de ele
    // existir). Esta escrita real em `readai_meetings` passa pelas policies normais
    // (`organization_id = current_org_id()`, migration 0058), que `withScheduler` não
    // satisfaria (a policy `_select_scheduler` é só de SELECT) — usar `withScheduler` aqui
    // seria um erro real de RLS, não só estilo.
    const readaiMeetingId = await withTenant(
      this.db,
      { organizationId: resolved.organizationId },
      (trx) =>
        trx
          .insertInto("readai_meetings")
          .values({
            organization_id: resolved.organizationId,
            external_meeting_id: payload.externalMeetingId,
            calendar_event_id: payload.calendarEventId,
            summary: payload.summary,
            transcript: payload.transcript,
            chapters: JSON.stringify(payload.chapters),
            action_items: JSON.stringify(payload.actionItems),
            participants: JSON.stringify(payload.participants),
            topics: JSON.stringify(payload.topics),
            received_at: new Date().toISOString(),
          })
          .onConflict((oc) =>
            oc.columns(["organization_id", "external_meeting_id"]).doUpdateSet({
              calendar_event_id: payload.calendarEventId,
              summary: payload.summary,
              transcript: payload.transcript,
              chapters: JSON.stringify(payload.chapters),
              action_items: JSON.stringify(payload.actionItems),
              participants: JSON.stringify(payload.participants),
              topics: JSON.stringify(payload.topics),
              received_at: new Date().toISOString(),
            }),
          )
          .returning(["id"])
          .executeTakeFirstOrThrow(),
    );

    reply.status(200).send();

    // Melhor esforço real (mesma disciplina de `triggerCommunicationAgentRun`): falha ao
    // enfileirar o workflow NUNCA pode virar um 5xx para o Read.ai depois de já termos
    // respondido 200 — só fica registrada em log. A reunião já está persistida em
    // `readai_meetings`; o pior caso é ela ficar sem matching até a próxima reentrega/retry.
    try {
      await this.temporalClient.startIngestWorkflow({
        organizationId: resolved.organizationId,
        readaiMeetingId: readaiMeetingId.id,
      });
    } catch (err) {
      this.logger.error(
        `falha ao iniciar readAiMeetingIngestWorkflow para readai_meeting_id=${readaiMeetingId.id} (melhor esforço, reunião já persistida): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
