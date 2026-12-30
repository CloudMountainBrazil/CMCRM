import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { computeContactMap, type ContactMapResult } from "./contact-map.js";
import { CompaniesService } from "../companies/companies.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
// Reaproveitado do módulo `documents` (Fase 6 do Gate F) — utilitário de storage sem estado,
// não é acesso a tabela de outro módulo (a regra absoluta doc 10 §2 item 3 é sobre SELECT em
// tabela alheia, não sobre compartilhar uma função pura de ler/gravar bytes em disco).
import { readStoredObject } from "../documents/storage/filesystem-storage.js";
import type { SendMessageDto } from "./dto/send-message.dto.js";
import type { UpdateCommunicationDto } from "./dto/update-communication.dto.js";
import { resolveCommunicationRowCondition } from "./communication-scope.js";

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente.");
  return root;
}

interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

const DETAIL_COLUMNS = [
  "communications.id",
  "communications.channel",
  "communications.contact_phone as contactPhone",
  "communications.contact_email as contactEmail",
  "communications.contact_name as contactName",
  "communications.subject",
  "communications.status",
  "communications.company_id as companyId",
  "company.name as companyName",
  "communications.opportunity_id as opportunityId",
  "opportunity.name as opportunityName",
  "communications.person_id as personId",
  "person.name as personName",
  "communications.assignee_user_id as assigneeUserId",
  "assignee.name as assigneeUserName",
  "communications.created_by_user_id as createdByUserId",
  "communications.last_message_at as lastMessageAt",
  "communications.last_message_preview as lastMessagePreview",
  "communications.created_at as createdAt",
  "communications.updated_at as updatedAt",
] as const;

/**
 * Dona de `communications`/`communication_messages` (doc 10 §2 item 3). Vínculos com
 * empresa/oportunidade/pessoa validados chamando o SERVIÇO do módulo dono, nunca SELECT
 * direto — mesma disciplina de `TasksService`/`ActivitiesService` (Fase 4). Recorte de
 * visibilidade por posse DIRETA (`assignee_user_id`/`created_by_user_id`), mesmo padrão
 * reforçado na Fase 4 (`resolveScopeCondition`, sem cruzar com `opportunities`).
 */
/**
 * Fase 1 do doc 20 — a forma mínima de uma comunicação que o executor de ação de IA precisa:
 * qual conversa, em qual canal, e qual identificador real do contato daquele canal.
 */
export interface AiTargetCommunication {
  id: string;
  contactEmail: string | null;
  contactPhone: string | null;
  channel: string;
}

@Injectable()
export class CommunicationsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(PeopleService) private readonly people: PeopleService,
  ) {}

  private async resolveViewer(trx: Transaction<Database>, email: string): Promise<ViewerScope> {
    const user = await trx
      .selectFrom("users")
      .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
      .select([
        "users.id",
        "users.role",
        "users.team_id as teamId",
        "permission_profiles.slug as profileSlug",
        "permission_profiles.data_scope as dataScope",
      ])
      .where("users.email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return {
      userId: user.id,
      role: user.role,
      profileSlug: user.profileSlug ?? null,
      dataScope: user.dataScope ?? "own",
      teamId: user.teamId,
    };
  }

  /** Mesmo padrão de `TasksService.resolveScopeCondition` (Fase 4, doc 10 §3), aplicado por `assignee_user_id`. */
  private async resolveScopeCondition(trx: Transaction<Database>, viewer: ViewerScope) {
    return resolveCommunicationRowCondition(trx, viewer);
  }

  private selectDetail(trx: Transaction<Database>, id?: string) {
    let builder = trx
      .selectFrom("communications")
      .leftJoin("users as assignee", "assignee.id", "communications.assignee_user_id")
      .leftJoin("companies as company", "company.id", "communications.company_id")
      .leftJoin("opportunities as opportunity", "opportunity.id", "communications.opportunity_id")
      .leftJoin("people as person", "person.id", "communications.person_id")
      .select(DETAIL_COLUMNS)
      // Fase 12 ampliada (11/08/2026, wireframe c413b355-...): direção da mensagem mais
      // recente — usada pela tela de e-mail para as pastas "Caixa de entrada"/"Enviados"
      // (opção LEVE, filtro client-side; não é sincronização real de pastas IMAP). Subquery
      // correlacionada em vez de coluna denormalizada nova em `communications`: sempre
      // reflete o dado real sem precisar manter dois pontos de escrita em sincronia
      // (`communications.service.ts#sendMessage` e `imap-sync.ts`).
      .select((eb) =>
        eb
          .selectFrom("communication_messages")
          .select("direction")
          .whereRef("communication_messages.communication_id", "=", "communications.id")
          .orderBy("communication_messages.sent_at", "desc")
          .limit(1)
          .as("lastMessageDirection"),
      )
      // doc 19 Fase 3: anatomia de caixa de e-mail na LISTA — quantas mensagens a conversa
      // tem e se alguma delas traz anexo. É o que qualquer cliente mostra antes de abrir
      // (o número ao lado do assunto e o clipe), e o que dizia se valia a pena abrir.
      // `::int` no cast porque `count(*)` é bigint e chegaria como string na tela.
      .select(
        sql<number>`(select count(*)::int from communication_messages m where m.communication_id = communications.id)`.as(
          "messageCount",
        ),
      )
      .select(
        sql<boolean>`exists (select 1 from communication_message_attachments a join communication_messages m on m.id = a.communication_message_id where m.communication_id = communications.id)`.as(
          "hasAttachments",
        ),
      );
    if (id) builder = builder.where("communications.id", "=", id);
    return builder;
  }

  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    filter: { status?: string; companyId?: string; opportunityId?: string; search?: string },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      if (filter.status) builder = builder.where("communications.status", "=", filter.status);
      // doc 12 Fase 4: aba "Comunicações" da Empresa 360 nunca foi religada — reusa este
      // mesmo `list()` filtrado, em vez de um endpoint novo.
      if (filter.companyId)
        builder = builder.where("communications.company_id", "=", filter.companyId);
      // doc 12 Fase 5: mesmo padrão, agora para a aba "Comunicações" da Oportunidade 360.
      if (filter.opportunityId)
        builder = builder.where("communications.opportunity_id", "=", filter.opportunityId);
      // Fase 12 ampliada (09/08/2026): busca real — assunto/contato (ILIKE direto) OU corpo
      // de alguma mensagem da thread (EXISTS contra `communication_messages`, nunca carrega
      // a thread inteira em memória só para filtrar). Sempre dentro do tenant context já
      // aberto por `withTenant` (RLS aplica de qualquer forma, mas o EXISTS já nasce escopado
      // por `communication_id` real da linha em avaliação, não por uma subquery org-wide solta).
      if (filter.search && filter.search.trim().length > 0) {
        const term = `%${filter.search.trim()}%`;
        builder = builder.where((eb) =>
          eb.or([
            eb("communications.subject", "ilike", term),
            eb("communications.contact_name", "ilike", term),
            eb("communications.contact_email", "ilike", term),
            eb.exists(
              eb
                .selectFrom("communication_messages")
                .select("id")
                .whereRef("communication_messages.communication_id", "=", "communications.id")
                .where("communication_messages.body", "ilike", term),
            ),
          ]),
        );
      }
      return builder.orderBy("communications.last_message_at", "desc").limit(500).execute();
    });
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const communication = await builder.executeTakeFirst();
      if (!communication) throw new NotFoundException("comunicação não encontrada");
      return communication;
    });
  }

  /**
   * doc 12 §3 Fase 13 — usado só por `AiApprovalDecisionListener` (`ai-agents`) para resolver,
   * de forma real e sem confiar em nada vindo do modelo, a comunicação em que o rascunho de
   * resposta aprovado (`draft_communication_reply`) deve ser registrado como nota interna.
   * Sem checagem de escopo por usuário (diferente de `findById`) — o autor real da decisão já
   * foi confirmado como podendo ver a APROVAÇÃO (que herda o recorte org-wide de `companies`,
   * `ApprovalsService.isRowInScope`); esta consulta só resolve qual é a thread mais recente
   * real da empresa, nunca decide permissão.
   */
  /**
   * Fase 1 do doc 20 — o canal e o telefone entram na resposta porque o executor de IA precisa
   * dos dois. `contact_email` é `null` numa thread de WhatsApp (o contato é identificado por
   * `contact_phone`), e sem saber o canal o executor não tem como conferir o remetente real
   * contra o dado que o modelo propôs.
   *
   * ⚠ "a mais recente da empresa" é uma aproximação, e desde esta fase é FALLBACK, não o
   * caminho principal — ver `findForAiExecution` e o comentário em
   * `AiActionExecutorService.resolveTargetCommunication`.
   */
  async findLatestByCompany(
    tenantContext: TenantContext,
    companyId: string,
  ): Promise<AiTargetCommunication | null> {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("communications")
        .select(["id", "contact_email as contactEmail", "contact_phone as contactPhone", "channel"])
        .where("company_id", "=", companyId)
        .orderBy("last_message_at", "desc")
        .limit(1)
        .executeTakeFirst(),
    ).then((row) => row ?? null);
  }

  /**
   * Fase 1 do doc 20, entregável 4 — a conversa REAL que originou a sugestão de IA, conferida
   * contra a empresa da aprovação.
   *
   * O `communicationId` chega pelo payload da aprovação, montado pelo worker. Ele não é dado
   * livre do modelo, mas passa por uma superfície que o modelo influencia, e a regra do produto
   * para esse tipo de id já está estabelecida desde o achado ALTO da Fase 2 (`actionArgs.
   * opportunityId`): o dado confiável e já escopado tem precedência, e o outro só é aceito
   * depois de conferido. Aqui a conferência é a mais simples possível e a única que importa —
   * a comunicação precisa pertencer à empresa que o humano viu no card.
   *
   * Sem recorte de perfil de propósito: quem chama é o executor de IA, no mesmo lugar em que
   * `findLatestByCompany` (que também não aplica recorte) já era chamado; o recorte de quem
   * PODE ver a conversa continua sendo aplicado por `findById`, na leitura pela tela.
   */
  async findForAiExecution(
    tenantContext: TenantContext,
    communicationId: string,
    companyId: string,
  ): Promise<AiTargetCommunication | null> {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("communications")
        .select(["id", "contact_email as contactEmail", "contact_phone as contactPhone", "channel"])
        .where("id", "=", communicationId)
        .where("company_id", "=", companyId)
        .executeTakeFirst(),
    ).then((row) => row ?? null);
  }

  /**
   * Fase 14 Tema 3 (correção do descarte silencioso, 23/09/2026) — mesmo espírito de
   * `findForAiExecution`, para o caso em que não existe empresa nenhuma para conferir: uma
   * thread nova de webmail público (ou domínio novo sob o teto de volume de
   * `resolveOrCreateCompanyByDomain`) nunca tem `company_id`, e exigi-lo aqui faria este
   * método nunca encontrar a comunicação (`company_id = NULL` nunca bate em SQL) — o mesmo
   * descarte silencioso que esta correção existe para eliminar, só que no executor em vez do
   * worker de ingestão. Escopo por organização (`withTenant`) é o único escopo real que existe
   * quando não há empresa — `create_lead` (`AiActionExecutorService`) é o único chamador.
   */
  async findByIdForAiExecution(
    tenantContext: TenantContext,
    communicationId: string,
  ): Promise<AiTargetCommunication | null> {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("communications")
        .select(["id", "contact_email as contactEmail", "contact_phone as contactPhone", "channel"])
        .where("id", "=", communicationId)
        .executeTakeFirst(),
    ).then((row) => row ?? null);
  }

  /**
   * Fase 12 (doc 12), "interface de leitura": `bodyHtml` (já sanitizado no servidor,
   * `email-sanitize.ts`, infra/temporal) e `attachments` (metadata real — nunca o conteúdo do
   * arquivo aqui, isso é `getAttachmentContent`, endpoint próprio) entram na mesma resposta,
   * uma query de anexos em lote por `communication_message_id in (...)` (não N+1 por mensagem).
   */
  /**
   * Doc 14 Fase 5 (escopo 4, métrica `tempo_resposta_horas`): horas entre uma mensagem RECEBIDA
   * e a primeira mensagem ENVIADA depois dela, na mesma conversa.
   *
   * Feito em SQL (`lateral`) e não em memória por um motivo prático: medir isso no Node exigiria
   * carregar todas as mensagens de todas as conversas do período. Só conta o primeiro par de
   * cada conversa — responder rápido a dez mensagens da mesma pessoa não é dez vezes o mérito de
   * responder rápido à primeira, e contar tudo faria a média premiar conversa comprida.
   */
  async firstResponseHours(
    tenantContext: TenantContext,
    periodStart: Date,
    periodEnd: Date,
  ): Promise<Array<{ assigneeUserId: string | null; hours: number }>> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const rows = await sql<{ assignee_user_id: string | null; hours: string }>`
        select c.assignee_user_id, extract(epoch from (r.sent_at - i.sent_at)) / 3600 as hours
        from communications c
        join lateral (
          select m.sent_at
          from communication_messages m
          where m.communication_id = c.id and m.direction = 'inbound'
            and m.sent_at >= ${periodStart} and m.sent_at <= ${periodEnd}
          order by m.sent_at asc
          limit 1
        ) i on true
        join lateral (
          select m.sent_at
          from communication_messages m
          where m.communication_id = c.id and m.direction = 'outbound' and m.sent_at > i.sent_at
          order by m.sent_at asc
          limit 1
        ) r on true
      `.execute(trx);
      return rows.rows.map((row) => ({
        assigneeUserId: row.assignee_user_id,
        hours: Number(row.hours),
      }));
    });
  }

  async listMessages(tenantContext: TenantContext, viewerEmail: string, communicationId: string) {
    // Reaproveita `findById` para o mesmo filtro de escopo (404 se fora do recorte de
    // visibilidade do perfil) antes de expor as mensagens da thread.
    await this.findById(tenantContext, viewerEmail, communicationId);
    return withTenant(this.db, tenantContext, async (trx) => {
      const messages = await trx
        .selectFrom("communication_messages")
        .leftJoin("users as author", "author.id", "communication_messages.author_user_id")
        .select([
          "communication_messages.id",
          "communication_messages.direction",
          "communication_messages.kind",
          "communication_messages.body",
          "communication_messages.body_html as bodyHtml",
          "communication_messages.wa_message_id as waMessageId",
          "communication_messages.delivery_status as deliveryStatus",
          "communication_messages.author_user_id as authorUserId",
          "author.name as authorName",
          // doc 19 Fase 3 (A05/D08): a anatomia da mensagem. Vai crua para a tela, inclusive
          // o `null` — que ali significa "esta mensagem é anterior ao cabeçalho existir" e
          // vira aviso explícito, nunca um traço que finge conferência.
          "communication_messages.from_address as fromAddress",
          "communication_messages.from_name as fromName",
          "communication_messages.to_addresses as toAddresses",
          "communication_messages.cc_addresses as ccAddresses",
          "communication_messages.bcc_addresses as bccAddresses",
          "communication_messages.subject as subject",
          "communication_messages.sent_at as sentAt",
        ])
        .where("communication_messages.communication_id", "=", communicationId)
        .orderBy("communication_messages.sent_at", "asc")
        .execute();

      if (messages.length === 0) return [];
      const attachments = await trx
        .selectFrom("communication_message_attachments")
        .select([
          "id",
          "communication_message_id as communicationMessageId",
          "file_name as fileName",
          "content_type as contentType",
          "size_bytes as sizeBytes",
          "scan_status as scanStatus",
          "content_id as contentId",
        ])
        .where(
          "communication_message_id",
          "in",
          messages.map((m) => m.id),
        )
        .execute();

      return messages.map((message) => ({
        ...message,
        attachments: attachments
          .filter((a) => a.communicationMessageId === message.id)
          .map(({ communicationMessageId: _communicationMessageId, ...rest }) => rest),
      }));
    });
  }

  /**
   * Fase 12 (doc 12), "interface de leitura": conteúdo binário real do anexo. NUNCA serve
   * arquivo com `scan_status` diferente de 'limpo' — 'pendente' (scan ainda não rodou),
   * 'infectado' e 'erro' (falha ao escanear, não é o mesmo que "escaneado e limpo") todos
   * bloqueiam o download com erro real, mesma disciplina de segurança de `documents`.
   */
  async getAttachmentContent(
    tenantContext: TenantContext,
    viewerEmail: string,
    messageId: string,
    attachmentId: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const message = await trx
        .selectFrom("communication_messages")
        .select(["id", "communication_id as communicationId"])
        .where("id", "=", messageId)
        .executeTakeFirst();
      if (!message) throw new NotFoundException("mensagem não encontrada");
      // Mesmo filtro de escopo de visibilidade de `findById` (404 se fora do recorte do perfil).
      await this.findById(tenantContext, viewerEmail, message.communicationId);

      const attachment = await trx
        .selectFrom("communication_message_attachments")
        .select([
          "file_name as fileName",
          "content_type as contentType",
          "storage_key as storageKey",
          "scan_status as scanStatus",
          "scan_error as scanError",
        ])
        .where("id", "=", attachmentId)
        .where("communication_message_id", "=", messageId)
        .executeTakeFirst();
      if (!attachment) throw new NotFoundException("anexo não encontrado");

      if (attachment.scanStatus === "infectado")
        throw new BadRequestException(
          `anexo bloqueado — ${attachment.scanError ?? "arquivo infectado"}.`,
        );
      if (attachment.scanStatus === "erro")
        throw new BadRequestException(
          `anexo bloqueado — falha ao escanear (${attachment.scanError ?? "motivo desconhecido"}), tente novamente mais tarde.`,
        );
      if (attachment.scanStatus !== "limpo")
        throw new BadRequestException(
          "anexo ainda em verificação de segurança — tente novamente em instantes.",
        );

      const data = await readStoredObject(
        getStorageRoot(),
        tenantContext.organizationId,
        attachment.storageKey,
      );
      return { fileName: attachment.fileName, contentType: attachment.contentType, data };
    });
  }

  /**
   * KPI "Tempo médio de resposta" de Meu Dia (doc 12 §3 Fase 2) — para cada comunicação no
   * escopo do viewer, pareia a primeira mensagem `inbound` pendente com a próxima `outbound`
   * que vem depois dela (primeira resposta humana real a um contato) e mede a distância em
   * horas. Retorna as amostras cruas (não agregadas) — quem decide a janela/bucket por dia é
   * `TodayService` (dona da apresentação do KPI, não desta tabela). Sem tabela de snapshot:
   * recomputado a partir de `communication_messages.sent_at` real a cada chamada (volume real
   * de teste é baixo, mesma disciplina de "3 linhas simples > abstração prematura" já usada
   * no resto do código).
   */
  async getResponseTimeSamples(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<Array<{ communicationId: string; respondedAt: Date; hours: number }>> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let scopedBuilder = trx.selectFrom("communications").select(["id"]);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) scopedBuilder = scopedBuilder.where(scopeCondition);
      const scopedIds = (await scopedBuilder.execute()).map((row) => row.id);
      if (scopedIds.length === 0) return [];

      const messages = await trx
        .selectFrom("communication_messages")
        .select(["communication_id as communicationId", "direction", "sent_at as sentAt"])
        .where("communication_id", "in", scopedIds)
        .orderBy("communication_id", "asc")
        .orderBy("sent_at", "asc")
        .execute();

      const samples: Array<{ communicationId: string; respondedAt: Date; hours: number }> = [];
      let pendingInboundAt: Date | null = null;
      let currentCommunicationId: string | null = null;
      for (const message of messages) {
        if (message.communicationId !== currentCommunicationId) {
          currentCommunicationId = message.communicationId;
          pendingInboundAt = null;
        }
        if (message.direction === "inbound") {
          if (pendingInboundAt === null) pendingInboundAt = new Date(message.sentAt);
        } else if (message.direction === "outbound" && pendingInboundAt !== null) {
          const respondedAt = new Date(message.sentAt);
          const hours = (respondedAt.getTime() - pendingInboundAt.getTime()) / 3_600_000;
          samples.push({ communicationId: message.communicationId, respondedAt, hours });
          pendingInboundAt = null;
        }
      }
      return samples;
    });
  }

  /**
   * Mapa de contato de doc 21 Fase 3 — quando o contato responde, por dia da semana e hora.
   *
   * Irmão simétrico de `getResponseTimeSamples` logo acima: a mesma varredura sobre
   * `communication_messages`, no mesmo escopo de visibilidade do perfil, lida no sentido
   * contrário (outbound -> inbound em vez de inbound -> outbound). O pareamento e a
   * bucketização vivem em `contact-map.ts`, função pura testada sem banco — aqui fica só o
   * SELECT e a leitura do fuso.
   *
   * ⚠ O fuso é o da ORGANIZAÇÃO, não UTC, e o cabeçalho de `contact-map.ts` explica por que
   * isso diverge de propósito do `dayKey` de `common/trend-window.ts`.
   *
   * Sem janela de tempo: o mapa é um padrão de comportamento, e recortar os últimos N dias
   * joga fora justamente a repetição que dá sentido à célula. O total volta no retorno para a
   * tela poder dizer sobre quantas respostas o desenho se apoia.
   */
  async getContactMap(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<ContactMapResult> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const organization = await trx
        .selectFrom("organizations")
        .select("timezone")
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirst();
      const timezone = organization?.timezone ?? "UTC";

      const viewer = await this.resolveViewer(trx, viewerEmail);
      let scopedBuilder = trx.selectFrom("communications").select(["id"]);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) scopedBuilder = scopedBuilder.where(scopeCondition);
      const scopedIds = (await scopedBuilder.execute()).map((row) => row.id);
      if (scopedIds.length === 0) {
        return { timezone, cells: [], total: 0, peak: null };
      }

      // A ordem é pré-condição de `computeContactMap`: a varredura é de uma passada só e
      // precisa ver as mensagens de cada thread em sequência cronológica.
      const messages = await trx
        .selectFrom("communication_messages")
        .select(["communication_id as communicationId", "direction", "sent_at as sentAt"])
        .where("communication_id", "in", scopedIds)
        .orderBy("communication_id", "asc")
        .orderBy("sent_at", "asc")
        .execute();

      return computeContactMap(messages, timezone);
    });
  }

  private async assertCompanyRef(
    tenantContext: TenantContext,
    viewerEmail: string,
    companyId: string,
  ) {
    try {
      await this.companies.findById(tenantContext, companyId, viewerEmail);
    } catch {
      throw new BadRequestException("empresa inválida");
    }
  }

  private async assertOpportunityRef(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ) {
    try {
      await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    } catch {
      throw new BadRequestException("oportunidade inválida");
    }
  }

  private async assertPersonRef(
    tenantContext: TenantContext,
    viewerEmail: string,
    personId: string,
  ) {
    try {
      await this.people.findById(tenantContext, personId, viewerEmail);
    } catch {
      throw new BadRequestException("pessoa inválida");
    }
  }

  private async assertAssigneeInOrg(trx: Transaction<Database>, userId: string) {
    const row = await trx
      .selectFrom("users")
      .select("id")
      .where("id", "=", userId)
      .executeTakeFirst();
    if (!row) throw new BadRequestException("responsável inválido");
  }

  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: UpdateCommunicationDto,
  ) {
    if (dto.companyId) await this.assertCompanyRef(tenantContext, viewerEmail, dto.companyId);
    if (dto.opportunityId)
      await this.assertOpportunityRef(tenantContext, viewerEmail, dto.opportunityId);
    if (dto.personId) await this.assertPersonRef(tenantContext, viewerEmail, dto.personId);

    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existingBuilder = trx.selectFrom("communications").select(["id"]).where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.executeTakeFirst();
      if (!existing) throw new NotFoundException("comunicação não encontrada");

      if (dto.assigneeUserId) await this.assertAssigneeInOrg(trx, dto.assigneeUserId);

      await trx
        .updateTable("communications")
        .set({
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.companyId !== undefined ? { company_id: dto.companyId } : {}),
          ...(dto.opportunityId !== undefined ? { opportunity_id: dto.opportunityId } : {}),
          ...(dto.personId !== undefined ? { person_id: dto.personId } : {}),
          ...(dto.assigneeUserId !== undefined ? { assignee_user_id: dto.assigneeUserId } : {}),
        })
        .where("id", "=", id)
        .execute();

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }

  /**
   * "Assumir conversa" — atribui a comunicação ao viewer autenticado e move de
   * `aguardando_humano` para `em_atendimento` (mesmo espírito do `claimedByMe` do
   * protótipo, agora persistido de verdade).
   */
  async claim(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existingBuilder = trx
        .selectFrom("communications")
        .select(["id", "status"])
        .where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.executeTakeFirst();
      if (!existing) throw new NotFoundException("comunicação não encontrada");

      await trx
        .updateTable("communications")
        .set({
          assignee_user_id: viewer.userId,
          status: existing.status === "resolvida" ? existing.status : "em_atendimento",
        })
        .where("id", "=", id)
        .execute();

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }

  /**
   * Envio real (`kind: "text"`) ou nota interna (`kind: "note"`, nunca sai por e-mail).
   * A integração WhatsApp Cloud API foi descontinuada (decisão do dono do produto): uma
   * thread histórica com `channel === "whatsapp"` continua legível (histórico preservado),
   * mas tentar enviar texto por ela devolve 400 com um motivo claro, nunca crasha e nunca
   * finge sucesso. Nenhuma linha é persistida se o envio real falhar — a mensagem nunca saiu
   * do CMCRM, então não existe registro dela ter saído.
   */
  /**
   * R1-02 (30/12/2026): o CMCRM não compõe nem responde e-mail. A conversa guardada fica para
   * consulta e aceita nota interna; o servidor de envio da organização serve só aos avisos.
   */
  async sendMessage(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: SendMessageDto,
  ) {
    const communication = await this.findById(tenantContext, viewerEmail, id);
    if (dto.kind !== "note") {
      throw new BadRequestException(
        communication.channel === "whatsapp"
          ? "canal WhatsApp foi descontinuado — histórico preservado, mas não é mais possível enviar por aqui."
          : "o CMCRM não envia mais e-mail por aqui — responda pelo seu programa de e-mail e registre o contato como atividade ou nota interna.",
      );
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      await trx
        .insertInto("communication_messages")
        .values({
          organization_id: tenantContext.organizationId,
          communication_id: id,
          direction: "outbound",
          kind: "note",
          body: dto.body,
          author_user_id: viewer.userId,
          sent_at: new Date().toISOString(),
        })
        .execute();
      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }
}
