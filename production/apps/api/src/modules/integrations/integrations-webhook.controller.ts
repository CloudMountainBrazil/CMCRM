import { Body, Controller, HttpCode, Inject, Logger, Post, Query, Req, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { withScheduler, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { IntegrationsTemporalClientService } from "./integrations-temporal-client.service.js";
import { verifyGooglePushToken } from "./google/verify-push-token.js";
import { verifySharedSecret } from "./shared/verify-shared-secret.js";
import { decryptSecret, CORREIO_INTEGRADO_EM_REVISAO } from "integrations-security";

interface GooglePubsubEnvelope {
  message?: { data?: string; messageId?: string };
}

interface GraphNotificationItem {
  subscriptionId?: string;
  clientState?: string;
  resource?: string;
}

interface GraphNotificationBody {
  value?: GraphNotificationItem[];
}

/**
 * Webhooks reais de sync (Google Pub/Sub, Microsoft Graph — ADR 0008/0009, doc 10 §3 Fase 7).
 * `@ApiExcludeController()`: mesmo padrão do webhook do WhatsApp — não é endpoint de produto.
 *
 * Achado registrado nesta fase (o prompt pediu para não assumir `rawBody` igual ao do
 * WhatsApp sem checar a documentação de cada provedor — confirmado): NENHUM dos dois webhooks
 * usa HMAC sobre o corpo bruto. O Pub/Sub do Google autentica via um JWT OIDC assinado no
 * header `Authorization: Bearer` (verificado contra a chave pública do Google, não contra o
 * corpo); o Graph da Microsoft autentica via `clientState` — um campo dentro do próprio JSON
 * já parseado, comparado em tempo constante. `rawBody: true` (`main.ts`) segue ativo APENAS
 * porque o webhook do WhatsApp (Fase 5) precisa dele — nenhum dos dois handlers abaixo lê
 * `request.rawBody`.
 */
@ApiExcludeController()
@Controller("integrations")
export class IntegrationsWebhookController {
  private readonly logger = new Logger(IntegrationsWebhookController.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(IntegrationsTemporalClientService)
    private readonly temporalClient: IntegrationsTemporalClientService,
  ) {}

  /**
   * Notificação real do Gmail (`users.watch` -> tópico Pub/Sub -> assinatura push -> aqui).
   * PENDENTE de execução real: sem `GOOGLE_PUBSUB_PUSH_AUDIENCE` configurado, todo POST é
   * rejeitado (nunca processado como se fosse confiável) — mesma disciplina do webhook do
   * WhatsApp (rejeitar, nunca fingir que uma notificação não verificada é real).
   */
  @Post("google/pubsub")
  @HttpCode(200)
  async googlePubsub(@Req() request: FastifyRequest, @Res() reply: FastifyReply) {
    const audience = process.env.GOOGLE_PUBSUB_PUSH_AUDIENCE;
    if (!audience) {
      this.logger.warn(
        "GOOGLE_PUBSUB_PUSH_AUDIENCE ausente — notificação do Pub/Sub rejeitada (nenhuma credencial de Google Workspace provisionada ainda)",
      );
      reply.status(401).send();
      return;
    }
    const verification = await verifyGooglePushToken(request.headers.authorization, {
      expectedAudience: audience,
    });
    if (!verification.valid) {
      this.logger.warn(`token OIDC do Pub/Sub rejeitado: ${verification.reason}`);
      reply.status(401).send();
      return;
    }

    const envelope = request.body as GooglePubsubEnvelope;
    const rawData = envelope.message?.data;
    if (!rawData) {
      reply.status(200).send();
      return;
    }
    // Corpo malformado nunca vira 500: o Pub/Sub reentrega toda resposta não-2xx, então um
    // `data` que nunca vai parsear ficaria em loop de reentrega para sempre. Log SEM o conteúdo
    // (é dado do e-mail do usuário) e 200 — descartar é a única saída que encerra a reentrega.
    let decoded: { emailAddress?: string; historyId?: string } | null;
    try {
      decoded = JSON.parse(Buffer.from(rawData, "base64").toString("utf8")) as {
        emailAddress?: string;
        historyId?: string;
      } | null;
    } catch {
      this.logger.warn(
        `corpo do Pub/Sub malformado (messageId=${envelope.message?.messageId ?? "?"}) — descartado`,
      );
      reply.status(200).send();
      return;
    }
    if (!decoded?.emailAddress || typeof decoded.emailAddress !== "string") {
      reply.status(200).send();
      return;
    }

    const connection = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("integration_connections")
        .select(["id", "organization_id"])
        .where("provider", "=", "google")
        .where("account_email", "=", decoded.emailAddress!)
        .executeTakeFirst(),
    );
    if (!connection) {
      this.logger.warn(
        `notificação do Pub/Sub para emailAddress=${decoded.emailAddress} sem conexão Google configurada — descartada`,
      );
      reply.status(200).send();
      return;
    }

    if (CORREIO_INTEGRADO_EM_REVISAO) {
      reply.status(200).send(); // 200 encerra a reentrega; nada é lido
      return;
    }

    await this.temporalClient.startIngestGoogleNotificationWorkflow({
      organizationId: connection.organization_id,
      connectionId: connection.id,
    });
    reply.status(200).send();
  }

  /**
   * Notificação real do Microsoft Graph (`/subscriptions`). Handshake síncrono de validação
   * (`?validationToken=`, ADR 0009 §7) — sem equivalente no Google/WhatsApp: a Microsoft
   * chama este endpoint com o token na query string UMA vez ao criar a subscription, exige
   * `text/plain` com o MESMO valor de volta, em até 10s, sem autenticação nenhuma (é
   * exatamente o que prova que o endpoint existe e responde, antes de confiar nele).
   */
  @Post("microsoft/notifications")
  @HttpCode(200)
  async microsoftNotifications(
    @Query("validationToken") validationToken: string | undefined,
    @Body() body: GraphNotificationBody,
    @Res() reply: FastifyReply,
  ) {
    if (validationToken) {
      reply.status(200).header("Content-Type", "text/plain").send(validationToken);
      return;
    }

    for (const item of body.value ?? []) {
      if (!item.subscriptionId) continue;
      const watch = await withScheduler(this.db, (trx) =>
        trx
          .selectFrom("integration_watches")
          .innerJoin(
            "integration_connections",
            "integration_connections.id",
            "integration_watches.connection_id",
          )
          .select([
            "integration_watches.organization_id as organizationId",
            "integration_watches.connection_id as connectionId",
            "integration_watches.resource as resource",
            "integration_watches.client_state_encrypted as clientStateEncrypted",
          ])
          .where("integration_watches.external_resource_id", "=", item.subscriptionId!)
          .executeTakeFirst(),
      );
      if (!watch) {
        this.logger.warn(
          `notificação do Graph para subscriptionId=${item.subscriptionId} sem watch correspondente — descartada`,
        );
        continue;
      }
      const expectedClientState = watch.clientStateEncrypted
        ? decryptSecret(watch.clientStateEncrypted)
        : undefined;
      if (!verifySharedSecret(item.clientState, expectedClientState)) {
        this.logger.warn(
          `clientState inválido para subscriptionId=${item.subscriptionId} — notificação descartada (possível forjada)`,
        );
        continue;
      }
      if (watch.resource !== "graph_mail" && watch.resource !== "graph_calendar") continue;
      if (CORREIO_INTEGRADO_EM_REVISAO && watch.resource === "graph_mail") continue;
      await this.temporalClient.startIngestMicrosoftNotificationWorkflow({
        organizationId: watch.organizationId,
        connectionId: watch.connectionId,
        resource: watch.resource,
      });
    }

    reply.status(200).send();
  }
}
