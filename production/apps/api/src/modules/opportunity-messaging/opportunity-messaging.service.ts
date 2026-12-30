import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { Kysely, Transaction } from "kysely";
import { Observable, fromEvent, merge, interval } from "rxjs";
import { filter, map } from "rxjs/operators";
import {
  ChaveDeMensagensError,
  cifrarTexto,
  decifrarTexto,
  whereOpportunityNotDeleted,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import {
  buildStorageKey,
  putObject,
  readStoredObject,
} from "../documents/storage/filesystem-storage.js";
import type { UploadedFile } from "../shared/multipart-upload.js";
import { OpportunityMessagingTemporalClientService } from "./opportunity-messaging-temporal-client.service.js";
import type {
  OpportunityMessageAttachmentDto,
  OpportunityMessageDto,
  OpportunityMessageThreadDto,
} from "./dto/opportunity-message.dto.js";

/**
 * F5 — mensageria interna Comercial↔PreSales, uma thread POR OPORTUNIDADE (sobrevive a várias
 * demandas sucessivas da mesma oportunidade, diferente de `presales_demands`/eventos, que são
 * por demanda).
 *
 * ## O que este serviço decide, e o que não decide
 *
 * Decide o upsert da thread, a gravação da mensagem e do anexo, e o sinal de push (mesmo padrão
 * `EventEmitter2` de `presales.service.ts`/`presales-inbound.service.ts`, canal próprio
 * `opportunity.message.created` para não colidir com `presales.demand.updated`). NÃO decide
 * quem do lado PreSales pode mandar mensagem — isso é responsabilidade do PreSales (autenticado
 * por `X-Pair-Key`, resolvido em `PresalesInboundService`), que chama `recordFromPresales`
 * dentro da MESMA transação da idempotência dele.
 *
 * ## Acesso do lado Comercial
 *
 * Reusa `OpportunitiesService.findById(tenantContext, viewerEmail, opportunityId)` — o mesmo
 * mecanismo que já resolve "este viewer enxerga esta oportunidade" em todo o resto do CRM
 * (lança `NotFoundException` quando não). Nenhum critério de visibilidade novo é inventado
 * aqui.
 */

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente (copiar .env.example para .env)");
  return root;
}

const PREVIEW_MAX_LENGTH = 140;

function buildPreview(body: string | null, fileName: string | undefined): string {
  if (body && body.trim()) {
    const trimmed = body.trim();
    return trimmed.length > PREVIEW_MAX_LENGTH
      ? `${trimmed.slice(0, PREVIEW_MAX_LENGTH)}…`
      : trimmed;
  }
  return fileName ? `📎 ${fileName}` : "";
}

/** Falha de chave vira 503 sem texto nem detalhe; nada é apagado. */
function comChave<T>(operacao: () => T): T {
  try {
    return operacao();
  } catch (erro) {
    if (!(erro instanceof ChaveDeMensagensError)) throw erro;
    new Logger("CifraDeMensagens").error(erro.message);
    throw new ServiceUnavailableException(
      "As mensagens estão indisponíveis: a cifra desta instalação precisa ser conferida.",
    );
  }
}

const previaCifrada = (organizationId: string, previa: string) => {
  const { valor, chave } = comChave(() =>
    cifrarTexto(organizationId, "opportunity_message_threads.preview", previa),
  );
  return { last_message_preview: valor, cifra_chave: chave };
};

const corpoCifrado = (organizationId: string, texto: string | null) => {
  if (texto === null) return { body: null, cifra_chave: null };
  const { valor, chave } = comChave(() =>
    cifrarTexto(organizationId, "opportunity_messages.body", texto),
  );
  return { body: valor, cifra_chave: chave };
};

const lerPrevia = (organizationId: string, valor: string | null, chave: string | null) =>
  comChave(() =>
    decifrarTexto(organizationId, "opportunity_message_threads.preview", valor, chave),
  );

@Injectable()
export class OpportunityMessagingService {
  private readonly logger = new Logger(OpportunityMessagingService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(OpportunityMessagingTemporalClientService)
    private readonly temporal: OpportunityMessagingTemporalClientService,
    @Inject(EventEmitter2) private readonly eventos: EventEmitter2,
  ) {}

  private async resolveViewerUser(
    trx: Transaction<Database>,
    email: string,
  ): Promise<{ id: string; name: string }> {
    const user = await trx
      .selectFrom("users")
      .select(["id", "name"])
      .where("email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return user;
  }

  /** Upsert da thread por `opportunity_id` — cria na primeira mensagem, atualiza depois. */
  private async upsertThread(
    trx: Transaction<Database>,
    params: {
      organizationId: string;
      opportunityId: string;
      awaitingComercialResponse: boolean;
      lastMessageAt: Date;
      lastMessagePreview: string;
    },
  ): Promise<{ id: string }> {
    const existing = await trx
      .selectFrom("opportunity_message_threads")
      .select("id")
      .where("opportunity_id", "=", params.opportunityId)
      .executeTakeFirst();

    if (existing) {
      await trx
        .updateTable("opportunity_message_threads")
        .set({
          awaiting_comercial_response: params.awaitingComercialResponse,
          last_message_at: params.lastMessageAt.toISOString(),
          ...previaCifrada(params.organizationId, params.lastMessagePreview),
        })
        .where("id", "=", existing.id)
        .execute();
      return { id: existing.id };
    }

    const id = randomUUID();
    await trx
      .insertInto("opportunity_message_threads")
      .values({
        id,
        organization_id: params.organizationId,
        opportunity_id: params.opportunityId,
        awaiting_comercial_response: params.awaitingComercialResponse,
        last_message_at: params.lastMessageAt.toISOString(),
        ...previaCifrada(params.organizationId, params.lastMessagePreview),
      })
      .execute();
    return { id };
  }

  private async insertMessage(
    trx: Transaction<Database>,
    params: {
      organizationId: string;
      threadId: string;
      opportunityId: string;
      senderSide: "comercial" | "presales";
      senderUserId: string | null;
      senderDisplayName: string;
      body: string | null;
    },
  ): Promise<{ id: string; createdAt: string }> {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    await trx
      .insertInto("opportunity_messages")
      .values({
        id,
        organization_id: params.organizationId,
        thread_id: params.threadId,
        opportunity_id: params.opportunityId,
        sender_side: params.senderSide,
        sender_user_id: params.senderUserId,
        sender_display_name: params.senderDisplayName,
        ...corpoCifrado(params.organizationId, params.body),
        created_at: createdAt,
      })
      .execute();
    return { id, createdAt };
  }

  /**
   * F12 do doc 16 reaproveitado aqui: o payload carrega só os IDs — quem recebe refaz a leitura
   * tenant-scoped de sempre (`getMessages`), então este canal nunca é a fonte de verdade do
   * conteúdo. Fire-and-forget de propósito: um listener quebrado é bug de UI, não pode derrubar
   * uma resposta HTTP já decidida.
   */
  private emitMessageCreated(organizationId: string, opportunityId: string): void {
    try {
      this.eventos.emit("opportunity.message.created", { organizationId, opportunityId });
    } catch (err) {
      this.logger.warn(
        `F5: falha ao emitir opportunity.message.created para a oportunidade ${opportunityId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private mapAttachment(row: {
    id: string;
    messageId: string;
    fileName: string;
    declaredMimeType: string;
    detectedMimeType: string | null;
    sizeBytes: string | number;
    status: string;
    scanVerdict: string | null;
    errorMessage: string | null;
    createdAt: Date | string;
  }): OpportunityMessageAttachmentDto {
    return {
      id: row.id,
      messageId: row.messageId,
      fileName: row.fileName,
      declaredMimeType: row.declaredMimeType,
      detectedMimeType: row.detectedMimeType,
      sizeBytes: Number(row.sizeBytes),
      status: row.status as OpportunityMessageAttachmentDto["status"],
      scanVerdict: row.scanVerdict,
      errorMessage: row.errorMessage,
      createdAt: new Date(row.createdAt).toISOString(),
    };
  }

  // ─── GET /opportunities/:opportunityId/messages ────────────────────────────────────────────

  async getMessages(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ): Promise<OpportunityMessageThreadDto> {
    // Lança NotFoundException se o viewer não tem acesso a esta oportunidade — mesmo mecanismo
    // usado no resto do CRM, nenhum critério de visibilidade novo.
    await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);

    return withTenant(this.db, tenantContext, async (trx) => {
      const thread = await trx
        .selectFrom("opportunity_message_threads")
        .select([
          "id",
          "last_message_at as lastMessageAt",
          "last_message_preview as lastMessagePreview",
          "cifra_chave as cifraChave",
          "awaiting_comercial_response as awaitingComercialResponse",
        ])
        .where("opportunity_id", "=", opportunityId)
        .executeTakeFirst();

      if (!thread) {
        return {
          id: null,
          opportunityId,
          lastMessageAt: null,
          lastMessagePreview: null,
          awaitingComercialResponse: false,
          messages: [],
        };
      }

      const messages = await trx
        .selectFrom("opportunity_messages")
        .select([
          "id",
          "thread_id as threadId",
          "opportunity_id as opportunityId",
          "sender_side as senderSide",
          "sender_user_id as senderUserId",
          "sender_display_name as senderDisplayName",
          "body",
          "cifra_chave as cifraChave",
          "created_at as createdAt",
        ])
        .where("thread_id", "=", thread.id)
        .orderBy("created_at", "asc")
        .execute();

      const attachments =
        messages.length === 0
          ? []
          : await trx
              .selectFrom("opportunity_message_attachments")
              .select([
                "id",
                "message_id as messageId",
                "file_name as fileName",
                "declared_mime_type as declaredMimeType",
                "detected_mime_type as detectedMimeType",
                "size_bytes as sizeBytes",
                "status",
                "scan_verdict as scanVerdict",
                "error_message as errorMessage",
                "created_at as createdAt",
              ])
              .where(
                "message_id",
                "in",
                messages.map((m) => m.id),
              )
              .execute();

      return {
        id: thread.id,
        opportunityId,
        lastMessageAt: thread.lastMessageAt ? new Date(thread.lastMessageAt).toISOString() : null,
        lastMessagePreview: lerPrevia(
          tenantContext.organizationId,
          thread.lastMessagePreview,
          thread.cifraChave,
        ),
        awaitingComercialResponse: thread.awaitingComercialResponse,
        messages: messages.map((m) => ({
          id: m.id,
          threadId: m.threadId,
          opportunityId: m.opportunityId,
          senderSide: m.senderSide as OpportunityMessageDto["senderSide"],
          senderUserId: m.senderUserId,
          senderDisplayName: m.senderDisplayName,
          body: comChave(() =>
            decifrarTexto(
              tenantContext.organizationId,
              "opportunity_messages.body",
              m.body,
              m.cifraChave,
            ),
          ),
          createdAt: new Date(m.createdAt).toISOString(),
          attachments: attachments
            .filter((a) => a.messageId === m.id)
            .map((a) => this.mapAttachment(a)),
        })),
      };
    });
  }

  // ─── POST /opportunities/:opportunityId/messages (lado Comercial) ─────────────────────────

  async sendComercialMessage(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
    input: { body?: string; file?: UploadedFile },
  ): Promise<OpportunityMessageDto> {
    await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);

    const body = input.body?.trim() ? input.body.trim() : null;
    if (!body && !input.file) {
      throw new BadRequestException("mensagem vazia: informe um texto ou anexe um arquivo");
    }

    let storageKey: string | undefined;
    let sizeBytes = 0;
    let checksumSha256: string | undefined;
    let detectedMimeType: string | null = null;
    const messageId = randomUUID();

    if (input.file) {
      storageKey = buildStorageKey("opportunity-messages", messageId);
      const meta = await putObject(getStorageRoot(), {
        organizationId: tenantContext.organizationId,
        key: storageKey,
        data: input.file.data,
        declaredMimeType: input.file.declaredMimeType,
      });
      sizeBytes = meta.sizeBytes;
      checksumSha256 = meta.checksumSha256;
      detectedMimeType = meta.detectedMimeType;
    }

    const preview = buildPreview(body, input.file?.fileName);

    const created = await withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewerUser(trx, viewerEmail);
      const thread = await this.upsertThread(trx, {
        organizationId: tenantContext.organizationId,
        opportunityId,
        awaitingComercialResponse: false,
        lastMessageAt: new Date(),
        lastMessagePreview: preview,
      });

      await trx
        .insertInto("opportunity_messages")
        .values({
          id: messageId,
          organization_id: tenantContext.organizationId,
          thread_id: thread.id,
          opportunity_id: opportunityId,
          sender_side: "comercial",
          sender_user_id: viewer.id,
          sender_display_name: viewer.name,
          ...corpoCifrado(tenantContext.organizationId, body),
        })
        .execute();
      const createdAt = new Date().toISOString();

      let attachment: OpportunityMessageAttachmentDto | null = null;
      if (input.file && storageKey) {
        const attachmentId = randomUUID();
        await trx
          .insertInto("opportunity_message_attachments")
          .values({
            id: attachmentId,
            organization_id: tenantContext.organizationId,
            message_id: messageId,
            file_name: input.file.fileName,
            storage_key: storageKey,
            declared_mime_type: input.file.declaredMimeType,
            detected_mime_type: detectedMimeType,
            size_bytes: sizeBytes,
            checksum_sha256: checksumSha256 ?? null,
            status: "processando",
          })
          .execute();
        attachment = {
          id: attachmentId,
          messageId,
          fileName: input.file.fileName,
          declaredMimeType: input.file.declaredMimeType,
          detectedMimeType,
          sizeBytes,
          status: "processando",
          scanVerdict: null,
          errorMessage: null,
          createdAt,
        };
      }

      const dto: OpportunityMessageDto = {
        id: messageId,
        threadId: thread.id,
        opportunityId,
        senderSide: "comercial",
        senderUserId: viewer.id,
        senderDisplayName: viewer.name,
        body,
        createdAt,
        attachments: attachment ? [attachment] : [],
      };
      return dto;
    });

    const attachmentId = created.attachments[0]?.id;
    if (input.file && storageKey && attachmentId) {
      await this.temporal.startAttachmentScan({
        organizationId: tenantContext.organizationId,
        opportunityId,
        attachmentId,
        storageKey,
      });
    }

    this.emitMessageCreated(tenantContext.organizationId, opportunityId);
    return created;
  }

  // ─── lado PreSales (chamado por PresalesInboundService, dentro da MESMA transação) ─────────

  /**
   * Grava a mensagem que veio do PreSales — chamada de dentro de `PresalesInboundService`,
   * dentro da MESMA transação (`withTenant`) que já reservou a idempotência daquele lado, para
   * que a reserva e a escrita comitem juntas. Sem anexo nesta fase (D — decisão do prompt: o
   * PreSales não envia anexo nesta direção ainda).
   */
  async recordFromPresales(
    trx: Transaction<Database>,
    params: {
      organizationId: string;
      opportunityId: string;
      senderDisplayName: string;
      body: string;
    },
  ): Promise<{ id: string; threadId: string }> {
    const trimmed = params.body.trim();
    const thread = await this.upsertThread(trx, {
      organizationId: params.organizationId,
      opportunityId: params.opportunityId,
      awaitingComercialResponse: true,
      lastMessageAt: new Date(),
      lastMessagePreview: buildPreview(trimmed, undefined),
    });
    const message = await this.insertMessage(trx, {
      organizationId: params.organizationId,
      threadId: thread.id,
      opportunityId: params.opportunityId,
      senderSide: "presales",
      senderUserId: null,
      senderDisplayName: params.senderDisplayName,
      body: trimmed || null,
    });
    return { id: message.id, threadId: thread.id };
  }

  /** Emite o mesmo sinal de push que `sendComercialMessage` emite, para o lado PreSales chamar após o commit. */
  notifyMessageCreated(organizationId: string, opportunityId: string): void {
    this.emitMessageCreated(organizationId, opportunityId);
  }

  // ─── GET /messages/:messageId/attachments/:attachmentId ───────────────────────────────────

  async getAttachmentContent(
    tenantContext: TenantContext,
    viewerEmail: string,
    messageId: string,
    attachmentId: string,
  ): Promise<{ fileName: string; contentType: string; data: Buffer }> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const message = await trx
        .selectFrom("opportunity_messages")
        .select(["id", "opportunity_id as opportunityId"])
        .where("id", "=", messageId)
        .executeTakeFirst();
      if (!message) throw new NotFoundException("mensagem não encontrada");

      // Mesmo filtro de escopo de visibilidade de `getMessages` (404 se fora do recorte do perfil).
      await this.opportunities.findById(tenantContext, viewerEmail, message.opportunityId);

      const attachment = await trx
        .selectFrom("opportunity_message_attachments")
        .select([
          "file_name as fileName",
          "declared_mime_type as declaredMimeType",
          "detected_mime_type as detectedMimeType",
          "storage_key as storageKey",
          "status",
          "error_message as errorMessage",
        ])
        .where("id", "=", attachmentId)
        .where("message_id", "=", messageId)
        .executeTakeFirst();
      if (!attachment) throw new NotFoundException("anexo não encontrado");

      if (attachment.status === "infectado") {
        throw new BadRequestException(
          `anexo bloqueado — ${attachment.errorMessage ?? "arquivo infectado"}.`,
        );
      }
      if (attachment.status === "falha") {
        throw new BadRequestException(
          `anexo bloqueado — falha ao escanear (${attachment.errorMessage ?? "motivo desconhecido"}), tente novamente mais tarde.`,
        );
      }
      if (attachment.status !== "limpo") {
        throw new BadRequestException(
          "anexo ainda em verificação de segurança — tente novamente em instantes.",
        );
      }

      const data = await readStoredObject(
        getStorageRoot(),
        tenantContext.organizationId,
        attachment.storageKey,
      );
      return {
        fileName: attachment.fileName,
        contentType: attachment.detectedMimeType ?? attachment.declaredMimeType,
        data,
      };
    });
  }

  // ─── GET /opportunities/:opportunityId/stream (SSE) ────────────────────────────────────────

  /**
   * Mesmo padrão de `PresalesService.streamOportunidade`: existência da oportunidade NESTE
   * tenant (não o recorte de visibilidade por perfil de `findById` — este canal só confirma
   * que a oportunidade pertence à organização do token, igual ao precedente que reproduz).
   */
  async streamOpportunity(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ): Promise<Observable<{ data: unknown }>> {
    // Achado da revisão de segurança desta fase: checar só a existência na organização (sem
    // repetir o filtro de visibilidade por perfil de `findById`) deixava um usuário autenticado
    // da MESMA organização, mas sem acesso a esta oportunidade específica, abrir o stream e
    // observar o sinal (organizationId+opportunityId, nunca o conteúdo) a cada mensagem nova —
    // confirmação de existência + cadência de atividade fora do recorte dele. `findById` já
    // lança `NotFoundException` quando o viewer não enxerga a oportunidade, mesmo mecanismo de
    // `getMessages`/`sendComercialMessage` acima.
    await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);

    type SinalDeMensagem = { organizationId: string; opportunityId: string };

    const sinais = fromEvent<SinalDeMensagem>(this.eventos, "opportunity.message.created").pipe(
      filter(
        (sinal) =>
          sinal.organizationId === tenantContext.organizationId &&
          sinal.opportunityId === opportunityId,
      ),
      map((sinal) => ({ data: sinal })),
    );

    const heartbeat = interval(20_000).pipe(map(() => ({ data: { type: "ping" as const } })));
    return merge(sinais, heartbeat);
  }

  // ─── Meu Dia: threads aguardando resposta do Comercial ─────────────────────────────────────

  /**
   * Reusa `OpportunitiesService.list` (o MESMO método público que já resolve o recorte "minhas
   * oportunidades" vs "toda a organização" por perfil) para filtrar as threads pendentes ao que
   * o viewer efetivamente enxerga — nenhum critério de visibilidade novo.
   */
  async listPendingForToday(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<
    Array<{
      id: string;
      opportunityId: string;
      opportunityName: string;
      lastMessageAt: string | null;
      lastMessagePreview: string | null;
    }>
  > {
    const [threads, visibleOpportunities] = await Promise.all([
      withTenant(this.db, tenantContext, (trx) =>
        trx
          .selectFrom("opportunity_message_threads")
          .innerJoin(
            "opportunities",
            "opportunities.id",
            "opportunity_message_threads.opportunity_id",
          )
          .select([
            "opportunity_message_threads.id as id",
            "opportunity_message_threads.opportunity_id as opportunityId",
            "opportunities.name as opportunityName",
            "opportunity_message_threads.last_message_at as lastMessageAt",
            "opportunity_message_threads.last_message_preview as lastMessagePreview",
            "opportunity_message_threads.cifra_chave as cifraChave",
          ])
          .$call(whereOpportunityNotDeleted)
          .where("opportunity_message_threads.awaiting_comercial_response", "=", true)
          .orderBy("opportunity_message_threads.last_message_at", "desc")
          .execute(),
      ),
      this.opportunities.list(tenantContext, viewerEmail),
    ]);

    const visibleIds = new Set(visibleOpportunities.map((o) => o.id));
    return threads
      .filter((t) => visibleIds.has(t.opportunityId))
      .map((t) => ({
        id: t.id,
        opportunityId: t.opportunityId,
        opportunityName: t.opportunityName,
        lastMessageAt: t.lastMessageAt ? new Date(t.lastMessageAt).toISOString() : null,
        lastMessagePreview: lerPrevia(
          tenantContext.organizationId,
          t.lastMessagePreview,
          t.cifraChave,
        ),
      }));
  }

  // ─── "Mensagens": inbox agregada (removida a integração WhatsApp Cloud API) ────────────────

  /**
   * `GET /opportunity-messaging/threads` — TODAS as threads com atividade que o viewer enxerga,
   * não só as pendentes de resposta do Comercial (mesmo recorte de visibilidade de
   * `listPendingForToday` acima, via `OpportunitiesService.list` — nenhum critério de
   * visibilidade novo). "Mensagens" (`MessagesPage.tsx`) virou a inbox agregada desta
   * mensageria depois que a integração WhatsApp Cloud API foi descontinuada; cada linha leva
   * para `/app/opportunities/:id`, já que a aba "Mensagens" da Oportunidade não tem deep-link
   * por URL neste app.
   */
  async listThreads(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<
    Array<{
      id: string;
      opportunityId: string;
      opportunityName: string;
      lastMessageAt: string | null;
      lastMessagePreview: string | null;
      awaitingComercialResponse: boolean;
    }>
  > {
    const [threads, visibleOpportunities] = await Promise.all([
      withTenant(this.db, tenantContext, (trx) =>
        trx
          .selectFrom("opportunity_message_threads")
          .innerJoin(
            "opportunities",
            "opportunities.id",
            "opportunity_message_threads.opportunity_id",
          )
          .select([
            "opportunity_message_threads.id as id",
            "opportunity_message_threads.opportunity_id as opportunityId",
            "opportunities.name as opportunityName",
            "opportunity_message_threads.last_message_at as lastMessageAt",
            "opportunity_message_threads.last_message_preview as lastMessagePreview",
            "opportunity_message_threads.cifra_chave as cifraChave",
            "opportunity_message_threads.awaiting_comercial_response as awaitingComercialResponse",
          ])
          .$call(whereOpportunityNotDeleted)
          .orderBy("opportunity_message_threads.last_message_at", "desc")
          .execute(),
      ),
      this.opportunities.list(tenantContext, viewerEmail),
    ]);

    const visibleIds = new Set(visibleOpportunities.map((o) => o.id));
    return threads
      .filter((t) => visibleIds.has(t.opportunityId))
      .map((t) => ({
        id: t.id,
        opportunityId: t.opportunityId,
        opportunityName: t.opportunityName,
        lastMessageAt: t.lastMessageAt ? new Date(t.lastMessageAt).toISOString() : null,
        lastMessagePreview: lerPrevia(
          tenantContext.organizationId,
          t.lastMessagePreview,
          t.cifraChave,
        ),
        awaitingComercialResponse: t.awaitingComercialResponse,
      }));
  }
}
