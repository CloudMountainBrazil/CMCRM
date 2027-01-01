import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { sql, type Kysely, type Transaction } from "kysely";
import { Observable, fromEvent, merge, interval } from "rxjs";
import { filter, map } from "rxjs/operators";
import {
  avaliarEstadoDoPar,
  ChaveDeMensagensError,
  cifrarTexto,
  lerTexto,
  lerEstadoDoPar,
  whereOpportunityNotDeleted,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { readStoredObject } from "../documents/storage/filesystem-storage.js";
import { OpportunityMessagingTemporalClientService } from "./opportunity-messaging-temporal-client.service.js";
import type {
  OpportunityMessageAttachmentDto,
  OpportunityMessageDto,
  OpportunityMessageThreadDto,
  EnvioAoCmpcpDto,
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** Contrato de mensagens v1: texto de 1 a 4.000 caracteres. */
export const TEXTO_MAXIMO = 4000;

/** A demanda devolvida, cancelada ou concluída não recebe mais mensagem daqui. */
const DEMANDA_ENCERRADA = ["returned", "cancelled", "completed"];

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

const previaCifrada = (organizationId: string, threadId: string, previa: string) => {
  const { valor, chave } = comChave(() =>
    cifrarTexto(organizationId, "opportunity_message_threads.preview", threadId, previa),
  );
  return { last_message_preview: valor, cifra_chave: chave };
};

const corpoCifrado = (organizationId: string, messageId: string, texto: string | null) => {
  if (texto === null) return { body: null, cifra_chave: null };
  const { valor, chave } = comChave(() =>
    cifrarTexto(organizationId, "opportunity_messages.body", messageId, texto),
  );
  return { body: valor, cifra_chave: chave };
};

const lerPrevia = (
  organizationId: string,
  threadId: string,
  valor: string | null,
  chave: string | null,
) =>
  comChave(
    () =>
      lerTexto(organizationId, "opportunity_message_threads.preview", threadId, valor, chave).texto,
  );

/** A mensagem com o código da demanda, para o histórico identificar cada uma. */
function selecionarMensagens(trx: Transaction<Database>) {
  return trx
    .selectFrom("opportunity_messages as m")
    .leftJoin("presales_demands as d", "d.id", "m.demand_id")
    .select([
      "m.id as id",
      "m.thread_id as threadId",
      "m.opportunity_id as opportunityId",
      "m.sender_side as senderSide",
      "m.sender_user_id as senderUserId",
      "m.sender_display_name as senderDisplayName",
      "m.body as body",
      "m.cifra_chave as cifraChave",
      "m.created_at as createdAt",
      "m.demand_id as demandId",
      "d.demand_ref as demandRef",
      "d.sequence as demandSequence",
      "m.delivery_status as deliveryStatus",
      "m.delivery_error as deliveryError",
      "m.read_at as readAt",
    ]);
}

type LinhaDeMensagem = Awaited<
  ReturnType<ReturnType<typeof selecionarMensagens>["executeTakeFirstOrThrow"]>
>;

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
          ...previaCifrada(params.organizationId, existing.id, params.lastMessagePreview),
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
        ...previaCifrada(params.organizationId, id, params.lastMessagePreview),
      })
      .execute();
    return { id };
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
    const envio = await this.condicaoDeEnvio(tenantContext, opportunityId);

    const conversa = await withTenant(this.db, tenantContext, async (trx) => {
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
          envio,
          messages: [],
        };
      }

      const messages = await selecionarMensagens(trx)
        .where("m.thread_id", "=", thread.id)
        .orderBy("m.created_at", "asc")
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
          thread.id,
          thread.lastMessagePreview,
          thread.cifraChave,
        ),
        awaitingComercialResponse: thread.awaitingComercialResponse,
        envio,
        messages: messages.map((m) =>
          this.paraDto(
            tenantContext.organizationId,
            m,
            attachments.filter((a) => a.messageId === m.id).map((a) => this.mapAttachment(a)),
          ),
        ),
      };
    });
    const messages = await Promise.all(
      conversa.messages.map(async (m) =>
        m.deliveryStatus === "pendente"
          ? { ...m, proximaTentativa: await this.temporal.tentativaDoEnvio(m.id) }
          : m,
      ),
    );
    return { ...conversa, messages };
  }

  // ─── POST /opportunities/:opportunityId/messages (lado Comercial) ─────────────────────────

  /** R10-01: por que dá, ou não dá, para mandar mensagem ao CMPCP sobre esta oportunidade. */
  async condicaoDeEnvio(
    tenantContext: TenantContext,
    opportunityId: string,
  ): Promise<EnvioAoCmpcpDto> {
    const par = await lerEstadoDoPar(this.db);
    const { integrado, motivo } = avaliarEstadoDoPar(par);
    const demandas = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("presales_demands")
        .select([
          "id",
          "demand_ref as demandRef",
          "sequence",
          sql<string | null>`sheet->>'title'`.as("titulo"),
        ])
        .where("opportunity_id", "=", opportunityId)
        .where("delivery_status", "=", "entregue")
        .where("discarded_at", "is", null)
        .where((eb) =>
          eb.or([
            eb("remote_status", "is", null),
            eb("remote_status", "not in", DEMANDA_ENCERRADA),
          ]),
        )
        .orderBy("sequence", "asc")
        .execute(),
    );
    let bloqueio: string | null = null;
    if (!integrado) bloqueio = motivo ?? "A ligação com o CMPCP não está ativa.";
    else if (!par.demandMessagesSupported) {
      bloqueio = "O CMPCP desta instalação ainda não recebe mensagens. Atualize o CMPCP.";
    } else if (demandas.length === 0) {
      bloqueio =
        "Não há demanda aberta e entregue ao CMPCP nesta oportunidade. Envie a demanda primeiro.";
    }
    return {
      disponivel: bloqueio === null,
      motivo: bloqueio,
      demandas: demandas.map((d) => ({
        id: d.id,
        demandRef: d.demandRef,
        sequence: Number(d.sequence),
        titulo: d.titulo,
      })),
    };
  }

  /** Começa a entrega; se o Temporal não responder, a linha fica `pendente` e o heartbeat reenvia. */
  private async dispararEntrega(organizationId: string, messageId: string): Promise<void> {
    try {
      await this.temporal.startDelivery({ organizationId, messageId });
    } catch (err) {
      this.logger.warn(
        `entrega da mensagem ${messageId} não iniciada: ${err instanceof Error ? err.name : "erro"}`,
      );
    }
  }

  async sendComercialMessage(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
    input: { body?: string; demandId?: string; messageId?: string },
  ): Promise<OpportunityMessageDto> {
    await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);

    const body = input.body?.trim() ?? "";
    if (!body) throw new BadRequestException("Escreva o texto da mensagem.");
    if (body.length > TEXTO_MAXIMO) {
      throw new BadRequestException(`A mensagem passa de ${TEXTO_MAXIMO} caracteres.`);
    }
    if (!ehUuid(input.demandId)) {
      throw new BadRequestException("Escolha a demanda desta mensagem.");
    }
    if (!ehUuid(input.messageId)) {
      throw new BadRequestException("Pedido incompleto: atualize a página e envie de novo.");
    }
    const messageId = input.messageId.toLowerCase();
    const demandId = input.demandId.toLowerCase();

    // Repetição do mesmo pedido devolve a mesma mensagem, mesmo que o envio já não esteja disponível.
    const repetida = await this.lerMensagem(tenantContext, messageId);
    if (repetida) return this.repeticao(tenantContext, repetida, opportunityId, demandId, body);

    const envio = await this.condicaoDeEnvio(tenantContext, opportunityId);
    if (!envio.disponivel) throw new ConflictException(envio.motivo);
    if (!envio.demandas.some((d) => d.id === demandId)) {
      throw new NotFoundException("Esta demanda não está aberta nesta oportunidade.");
    }

    const criada = await withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewerUser(trx, viewerEmail);
      const thread = await this.upsertThread(trx, {
        organizationId: tenantContext.organizationId,
        opportunityId,
        awaitingComercialResponse: false,
        lastMessageAt: new Date(),
        lastMessagePreview: buildPreview(body, undefined),
      });
      const inserida = await trx
        .insertInto("opportunity_messages")
        .values({
          id: messageId,
          organization_id: tenantContext.organizationId,
          thread_id: thread.id,
          opportunity_id: opportunityId,
          demand_id: demandId,
          delivery_status: "pendente",
          sender_side: "comercial",
          sender_user_id: viewer.id,
          sender_display_name: viewer.name,
          ...corpoCifrado(tenantContext.organizationId, messageId, body),
        })
        .onConflict((oc) => oc.column("id").doNothing())
        .returning("id")
        .executeTakeFirst();
      return inserida !== undefined;
    });

    const gravada = await this.lerMensagem(tenantContext, messageId);
    // Sem linha visível: o identificador já existe fora desta organização.
    if (!gravada)
      throw new ConflictException("Pedido recusado: atualize a página e envie de novo.");
    if (!criada) return this.repeticao(tenantContext, gravada, opportunityId, demandId, body);

    await this.dispararEntrega(tenantContext.organizationId, messageId);
    this.emitMessageCreated(tenantContext.organizationId, opportunityId);
    return gravada;
  }

  private async repeticao(
    tenantContext: TenantContext,
    gravada: OpportunityMessageDto,
    opportunityId: string,
    demandId: string,
    body: string,
  ): Promise<OpportunityMessageDto> {
    if (
      gravada.senderSide !== "comercial" ||
      gravada.opportunityId !== opportunityId ||
      gravada.demandId !== demandId ||
      gravada.body !== body
    ) {
      throw new ConflictException("Este pedido já foi usado por outra mensagem.");
    }
    if (gravada.deliveryStatus === "pendente") {
      await this.dispararEntrega(tenantContext.organizationId, gravada.id);
    }
    return gravada;
  }

  private async lerMensagem(
    tenantContext: TenantContext,
    messageId: string,
  ): Promise<OpportunityMessageDto | null> {
    const linha = await withTenant(this.db, tenantContext, (trx) =>
      selecionarMensagens(trx).where("m.id", "=", messageId).executeTakeFirst(),
    );
    return linha ? this.paraDto(tenantContext.organizationId, linha, []) : null;
  }

  private paraDto(
    organizationId: string,
    m: LinhaDeMensagem,
    attachments: OpportunityMessageAttachmentDto[],
  ): OpportunityMessageDto {
    const lado = m.senderSide as OpportunityMessageDto["senderSide"];
    return {
      id: m.id,
      threadId: m.threadId,
      opportunityId: m.opportunityId,
      senderSide: lado,
      senderUserId: m.senderUserId,
      senderDisplayName: m.senderDisplayName,
      body: comChave(
        () =>
          lerTexto(organizationId, "opportunity_messages.body", m.id, m.body, m.cifraChave).texto,
      ),
      createdAt: new Date(m.createdAt).toISOString(),
      demandId: m.demandId,
      demandRef: m.demandRef,
      demandSequence: m.demandSequence,
      // Enviada daqui sem estado: é o histórico que nunca saiu (sem disparo retroativo).
      deliveryStatus:
        lado === "comercial"
          ? ((m.deliveryStatus as OpportunityMessageDto["deliveryStatus"]) ?? "nao_enviada")
          : null,
      deliveryError: m.deliveryError,
      readAt: m.readAt ? new Date(m.readAt).toISOString() : null,
      attachments,
    };
  }

  /** R10: a pessoa reenvia o que falhou, com o mesmo identificador. */
  async reenviar(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
    messageId: string,
  ): Promise<OpportunityMessageDto> {
    await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    const m = ehUuid(messageId) ? await this.lerMensagem(tenantContext, messageId) : null;
    if (!m || m.opportunityId !== opportunityId) {
      throw new NotFoundException("mensagem não encontrada");
    }
    if (m.deliveryStatus !== "falhou") {
      throw new ConflictException("Só mensagem com falha pode ser enviada de novo.");
    }
    const envio = await this.condicaoDeEnvio(tenantContext, opportunityId);
    if (!envio.disponivel) throw new ConflictException(envio.motivo);
    if (!envio.demandas.some((d) => d.id === m.demandId)) {
      throw new ConflictException("A demanda desta mensagem foi encerrada.");
    }
    await withTenant(this.db, tenantContext, (trx) =>
      trx
        .updateTable("opportunity_messages")
        .set({ delivery_status: "pendente", delivery_error: null })
        .where("id", "=", m.id)
        .where("delivery_status", "=", "falhou")
        .execute(),
    );
    await this.dispararEntrega(tenantContext.organizationId, m.id);
    this.emitMessageCreated(tenantContext.organizationId, opportunityId);
    return { ...m, deliveryStatus: "pendente", deliveryError: null };
  }

  /** A pessoa abriu a conversa: o que chegou do CMPCP fica lido, e ele é avisado. */
  async marcarLidas(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ): Promise<{ lidas: number }> {
    await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    const lidas = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .updateTable("opportunity_messages")
        .set({ read_at: new Date().toISOString() })
        .where("opportunity_id", "=", opportunityId)
        .where("sender_side", "=", "presales")
        .where("read_at", "is", null)
        .returning(["id", "remote_message_id as remota"])
        .execute(),
    );
    for (const m of lidas) {
      if (m.remota) await this.dispararEntrega(tenantContext.organizationId, m.id);
    }
    return { lidas: lidas.length };
  }

  // ─── lado PreSales (chamado por PresalesInboundService, dentro da MESMA transação) ─────────

  /**
   * Grava a mensagem que veio do CMPCP. A identidade (`messageId` de lá, por demanda) é única no
   * banco: repetição devolve o recibo original sem tocar em nada, e conteúdo ou autor diferente
   * com a mesma identidade é conflito.
   */
  async recordFromPresales(
    trx: Transaction<Database>,
    params: {
      organizationId: string;
      opportunityId: string;
      demandId: string;
      messageId: string;
      authorId: string;
      senderDisplayName: string;
      body: string;
    },
  ): Promise<
    { estado: "criada" | "repetida"; id: string; recebidaEm: string } | { estado: "conflito" }
  > {
    const existente = async () => {
      const m = await trx
        .selectFrom("opportunity_messages")
        .select([
          "id",
          "body",
          "cifra_chave as cifraChave",
          "sender_display_name as nome",
          "remote_author_id as autor",
          "privacy_acted_at as ocultada",
          "created_at as criada",
        ])
        .where("demand_id", "=", params.demandId)
        .where("remote_message_id", "=", params.messageId)
        .where("sender_side", "=", "presales")
        .executeTakeFirst();
      if (!m) return null;
      const { texto, ilegivel } = comChave(() =>
        lerTexto(params.organizationId, "opportunity_messages.body", m.id, m.body, m.cifraChave),
      );
      // Sem abrir não se sabe se é a mesma: nem conflito, nem recibo. 503, e o CMPCP reenvia.
      if (ilegivel && m.ocultada === null && m.autor === params.authorId) {
        throw new ServiceUnavailableException(
          "A mensagem já recebida não pôde ser aberta para comparação. Tente novamente.",
        );
      }
      // Depois de uma decisão de privacidade só o id do autor vale: repetir não restaura nada.
      return m.autor === params.authorId &&
        (m.ocultada !== null || (texto === params.body && m.nome === params.senderDisplayName))
        ? {
            estado: "repetida" as const,
            id: m.id,
            recebidaEm: new Date(m.criada).toISOString(),
          }
        : { estado: "conflito" as const };
    };

    // Duas entregas ao mesmo tempo: a segunda espera a primeira e então a enxerga.
    const trava = `${params.demandId}|${params.messageId}`;
    await sql`select pg_advisory_xact_lock(hashtextextended(${trava}, 0))`.execute(trx);
    const anterior = await existente();
    if (anterior) return anterior;

    const thread = await this.upsertThread(trx, {
      organizationId: params.organizationId,
      opportunityId: params.opportunityId,
      awaitingComercialResponse: true,
      lastMessageAt: new Date(),
      lastMessagePreview: buildPreview(params.body, undefined),
    });
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    await trx
      .insertInto("opportunity_messages")
      .values({
        id,
        organization_id: params.organizationId,
        thread_id: thread.id,
        opportunity_id: params.opportunityId,
        demand_id: params.demandId,
        remote_message_id: params.messageId,
        remote_author_id: params.authorId,
        sender_side: "presales",
        sender_user_id: null,
        sender_display_name: params.senderDisplayName,
        ...corpoCifrado(params.organizationId, id, params.body),
        created_at: createdAt,
      })
      .execute();
    return { estado: "criada", id, recebidaEm: createdAt };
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
          t.id,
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
          t.id,
          t.lastMessagePreview,
          t.cifraChave,
        ),
        awaitingComercialResponse: t.awaitingComercialResponse,
      }));
  }
}
