import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import nodemailer from "nodemailer";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { computeContactMap, type ContactMapResult } from "./contact-map.js";
import { CompaniesService } from "../companies/companies.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
import { CustomEmailIntegrationService } from "../integrations/custom-email/custom-email-integration.service.js";
import { describeError } from "../integrations/custom-email/custom-email-client.js";
import { resolvePublicHost, sendMail } from "integrations-security";
// Reaproveitado do módulo `documents` (Fase 6 do Gate F) — utilitário de storage sem estado,
// não é acesso a tabela de outro módulo (a regra absoluta doc 10 §2 item 3 é sobre SELECT em
// tabela alheia, não sobre compartilhar uma função pura de ler/gravar bytes em disco).
import { readStoredObject } from "../documents/storage/filesystem-storage.js";
import { RateLimitBucketStore } from "../shared/rate-limit-bucket-store.js";
import type { CreateCommunicationDto } from "./dto/create-communication.dto.js";
import type { SendMessageDto } from "./dto/send-message.dto.js";
import type { UpdateCommunicationDto } from "./dto/update-communication.dto.js";
import { sanitizeOutboundEmailHtml } from "./outbound-email-sanitize.js";
import { isOwnRowsProfile } from "../permissions/row-scope.js";

/**
 * Ressalva S2 da revisão de segurança (F2, U-CRMA-26): `create` dispara envio SMTP real sem
 * nenhum limite de taxa — mesmo motivo que já valeu para `CopilotRateLimitGuard` (Fase 20),
 * aqui o produto final é e-mail de verdade para o destinatário, não só custo de IA. Mesmo motor
 * (`RateLimitBucketStore`) e mesma janela fixa que os 3 guards já usam — nada de implementação
 * nova. Dois recortes porque o abuso tem duas formas: UM usuário comprometido (por conta) e
 * MUITOS usuários da mesma organização em conluio ou automação (por organização).
 */
const COMMUNICATIONS_SEND_WINDOW_MS = 60 * 60 * 1000;
const COMMUNICATIONS_SEND_MAX_PER_USER = 30;
const COMMUNICATIONS_SEND_MAX_PER_ORG = 200;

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
    @Inject(CustomEmailIntegrationService)
    private readonly customEmail: CustomEmailIntegrationService,
  ) {}

  /** Namespace próprio (`communications:`) — baldes compartilhados por instância, mesmo cuidado documentado em `RateLimitBucketStore`. */
  private readonly sendRateLimit = new RateLimitBucketStore();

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
    // CRM-B (dono, 06/12/2026): Executivo e Visualizador NÃO veem mais a organização — caem no
    // predicado de dono do fim da função (`isOwnRowsProfile`).
    if (viewer.role === "org_admin") {
      return null;
    }
    if (viewer.profileSlug === "gestor-comercial") {
      const managedTeams = await trx
        .selectFrom("teams")
        .select("id")
        .where("manager_user_id", "=", viewer.userId)
        .execute();
      const teamIds = managedTeams.map((t) => t.id);
      if (teamIds.length === 0) return sql<boolean>`false`;
      return sql<boolean>`communications.assignee_user_id in (select id from users where team_id in (${sql.join(teamIds)}))`;
    }
    if (viewer.profileSlug === "pre-vendas") {
      return sql<boolean>`(communications.assignee_user_id = ${viewer.userId} or communications.created_by_user_id = ${viewer.userId})`;
    }
    // `data_scope` legacy (perfil de antes da migration 0122) mantém a visão da organização;
    // `own`, e usuário sem perfil, só enxergam o que é seu (decisão do dono, 18/11/2026).
    if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
    return sql<boolean>`(communications.assignee_user_id = ${viewer.userId} or communications.created_by_user_id = ${viewer.userId})`;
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
   * U-CRMA-26 (QA F2, 08/11/2026, CMCRM-030): `POST /communications` — o controller só tinha
   * `PATCH :id`/`PATCH :id/claim`/`POST :id/messages`, todos exigindo uma thread JÁ existente;
   * não havia como abrir conversa com um contato novo do zero (botão "+ Novo e-mail" ficava
   * desabilitado no frontend por este motivo exato). Mesma regra de envio real do
   * `sendMessage` abaixo (conexão PESSOAL via `resolveSendableConnection`, revalidação de host
   * anti-DNS-rebinding, sanitização de HTML, erro real nunca sucesso fingido) — a diferença é
   * que aqui não existe `communications` para ler: a linha nasce junto com a primeira
   * mensagem, na mesma transação da persistência (o envio real via SMTP acontece ANTES,
   * fora da transação, pelo mesmo motivo do `sendMessage`: nunca persistir uma mensagem que
   * não saiu de verdade).
   */
  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateCommunicationDto) {
    this.sendRateLimit.consume(
      `communications:user:${viewerEmail}`,
      COMMUNICATIONS_SEND_WINDOW_MS,
      COMMUNICATIONS_SEND_MAX_PER_USER,
      "muitos e-mails enviados por este usuário em pouco tempo",
    );
    this.sendRateLimit.consume(
      `communications:org:${tenantContext.organizationId}`,
      COMMUNICATIONS_SEND_WINDOW_MS,
      COMMUNICATIONS_SEND_MAX_PER_ORG,
      "muitos e-mails enviados por esta organização em pouco tempo",
    );

    if (dto.companyId) await this.assertCompanyRef(tenantContext, viewerEmail, dto.companyId);
    if (dto.opportunityId)
      await this.assertOpportunityRef(tenantContext, viewerEmail, dto.opportunityId);

    const connection = await this.customEmail.resolveSendableConnection(tenantContext, viewerEmail);
    if (!connection) {
      throw new BadRequestException(
        "nenhuma conexão de e-mail configurada (pessoal, em Minha Conta, ou da organização, em Administração > Integrações).",
      );
    }

    let resolvedIp: string;
    try {
      resolvedIp = await resolvePublicHost(connection.smtpHost);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "host de envio não permitido.",
      );
    }

    const sanitizedBodyHtml = dto.bodyHtml ? sanitizeOutboundEmailHtml(dto.bodyHtml) : null;
    let externalMessageId: string | null = null;
    try {
      const transport = nodemailer.createTransport({
        host: resolvedIp,
        port: connection.smtpPort,
        secure: connection.smtpUseTls,
        tls: connection.smtpUseTls ? { servername: connection.smtpHost } : undefined,
        auth: { user: connection.username, pass: connection.password },
      });
      const info = await sendMail(transport, {
        from: connection.username,
        to: dto.to,
        cc: dto.cc && dto.cc.length > 0 ? dto.cc : undefined,
        bcc: dto.bcc && dto.bcc.length > 0 ? dto.bcc : undefined,
        subject: dto.subject,
        text: dto.body,
        html: sanitizedBodyHtml ?? undefined,
      });
      transport.close();
      externalMessageId = info.messageId ?? null;
    } catch (err) {
      throw new BadRequestException(`Não foi possível enviar o e-mail: ${describeError(err)}`);
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const nowIso = new Date().toISOString();
      const preview = dto.body.length > 140 ? `${dto.body.slice(0, 140)}…` : dto.body;
      const communicationId = randomUUID();

      await trx
        .insertInto("communications")
        .values({
          id: communicationId,
          organization_id: tenantContext.organizationId,
          channel: "email",
          contact_email: dto.to[0],
          contact_name: dto.contactName ?? null,
          company_id: dto.companyId ?? null,
          opportunity_id: dto.opportunityId ?? null,
          assignee_user_id: viewer.userId,
          created_by_user_id: viewer.userId,
          status: "em_atendimento",
          subject: dto.subject,
          last_message_at: nowIso,
          last_message_preview: preview,
        })
        .execute();

      await trx
        .insertInto("communication_messages")
        .values({
          organization_id: tenantContext.organizationId,
          communication_id: communicationId,
          direction: "outbound",
          kind: "text",
          body: dto.body,
          body_html: sanitizedBodyHtml,
          wa_message_id: null,
          external_message_id: externalMessageId,
          delivery_status: "sent",
          author_user_id: viewer.userId,
          from_address: connection.username,
          from_name: null,
          to_addresses: JSON.stringify(dto.to.map((address) => ({ address, name: null }))),
          cc_addresses:
            dto.cc && dto.cc.length > 0
              ? JSON.stringify(dto.cc.map((address) => ({ address, name: null })))
              : null,
          bcc_addresses:
            dto.bcc && dto.bcc.length > 0
              ? JSON.stringify(dto.bcc.map((address) => ({ address, name: null })))
              : null,
          subject: dto.subject,
          sent_at: nowIso,
        })
        .execute();

      return this.selectDetail(trx, communicationId).executeTakeFirstOrThrow();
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
  async sendMessage(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: SendMessageDto,
  ) {
    const communication = await this.findById(tenantContext, viewerEmail, id);

    // A integração WhatsApp Cloud API foi descontinuada — nenhum caminho real ainda seta este
    // valor (o ramo `channel === "whatsapp"` abaixo sempre lança antes de chegar aqui), mas a
    // coluna `wa_message_id` continua existindo para o histórico de mensagens antigas.
    const waMessageId: string | null = null;
    let externalMessageId: string | null = null;
    let deliveryStatus: string | null = null;
    // Fase 12 ampliada (09/08/2026): calculado uma única vez no ramo de e-mail (se houver
    // `dto.bodyHtml`) e reaproveitado tanto no envio (SMTP) quanto na persistência —
    // nunca sanitiza duas vezes o mesmo HTML.
    let sanitizedBodyHtml: string | null = null;
    // doc 19 Fase 3 (A05): o envio SEMPRE soube para quem estava mandando — `to`/`cc`/`bcc`
    // chegam no DTO e vão para o SMTP —, mas nada disso era persistido: reaberta a thread,
    // uma resposta enviada para três pessoas era indistinguível de uma resposta ao contato.
    // Ficam `null` fora do ramo de e-mail (WhatsApp e nota interna não têm cabeçalho, e `[]`
    // ali afirmaria que a mensagem foi para ninguém).
    let emailFromAddress: string | null = null;
    let emailToAddresses: Array<{ address: string; name: string | null }> | null = null;
    let emailCcAddresses: Array<{ address: string; name: string | null }> | null = null;
    let emailBccAddresses: Array<{ address: string; name: string | null }> | null = null;
    let emailSubject: string | null = null;
    /**
     * O assunto que a PESSOA escreveu, separado do `emailSubject` que de fato viajou no
     * e-mail. A diferença importa: sem `dto.subject`, o serviço calcula um fallback
     * (`Re: <assunto da thread>` ou `Re: <nome do contato>`) — e fixar ESSE texto como o
     * assunto de uma thread que não tem nenhum gravaria para sempre um assunto que ninguém
     * quis escrever.
     */
    let assuntoEscritoPorAlguem: string | null = null;
    if (dto.kind === "text" && communication.channel === "whatsapp") {
      // A integração WhatsApp Cloud API foi descontinuada (decisão do dono do produto,
      // Fase 5/mensageria PreSales): o histórico da thread continua preservado e legível,
      // mas não existe mais nenhum caminho real de envio por este canal — erro claro e
      // visível (400), nunca 500 genérico e nunca sucesso fingido.
      throw new BadRequestException(
        "canal WhatsApp foi descontinuado — histórico preservado, mas não é mais possível enviar por aqui.",
      );
    } else if (dto.kind === "text" && communication.channel === "email") {
      // Fase 12 (doc 12): envio real via SMTP (IMAP/SMTP genérico) — sem OAuth (Google/
      // Microsoft), o caminho real hoje é a conexão custom. Prioriza a conexão PESSOAL de
      // quem está respondendo; sem pessoal, cai para a compartilhada da organização
      // (`resolveSendableConnection`) — mesma regra "erro real, nunca finge sucesso" do ramo
      // WhatsApp acima.
      if (!communication.contactEmail && (!dto.to || dto.to.length === 0)) {
        throw new BadRequestException(
          "comunicação sem e-mail de contato — envio via e-mail exige `contact_email` ou `to` explícito.",
        );
      }
      const connection = await this.customEmail.resolveSendableConnection(
        tenantContext,
        viewerEmail,
      );
      if (!connection) {
        throw new BadRequestException(
          "nenhuma conexão de e-mail configurada (pessoal, em Minha Conta, ou da organização, em Administração > Integrações).",
        );
      }
      // Achados HIGH/LOW da revisão de segurança da Fase 12: (1) revalida o host a cada envio,
      // mesmo raciocínio anti-DNS-rebinding do polling (`imap-sync.ts`) — a conexão pode ter
      // sido salva dias atrás apontando para um host público, e o DNS repontado depois; (2)
      // erro devolvido ao frontend passa pelo mesmo `describeError()` do teste de conexão, não
      // o `err.message` cru do nodemailer (que pode incluir banner/resposta bruta do servidor).
      let resolvedIp: string;
      try {
        resolvedIp = await resolvePublicHost(connection.smtpHost);
      } catch (err) {
        throw new BadRequestException(
          err instanceof Error ? err.message : "host de envio não permitido.",
        );
      }
      // Fase 12 ampliada (09/08/2026): assunto real com prefill `Re:` a partir do assunto
      // persistido da própria thread (`communications.subject`, ver migration 0029) — nunca
      // mais o hardcoded "Re: <nome do contato>". `dto.subject`, quando enviado pelo cliente
      // (frontend permite editar o prefill), sempre prevalece.
      const effectiveSubject =
        dto.subject ??
        (communication.subject
          ? `Re: ${communication.subject}`
          : `Re: ${communication.contactName ?? communication.contactEmail}`);
      emailSubject = effectiveSubject;
      assuntoEscritoPorAlguem = dto.subject?.trim() ? dto.subject.trim() : null;
      let effectiveTo: string[];
      if (dto.to && dto.to.length > 0) {
        effectiveTo = dto.to;
      } else if (communication.contactEmail) {
        effectiveTo = [communication.contactEmail];
      } else {
        effectiveTo = [];
      }
      if (effectiveTo.length === 0) {
        throw new BadRequestException(
          "nenhum destinatário resolvido — informe `to` ou vincule um e-mail de contato à comunicação.",
        );
      }
      emailFromAddress = connection.username;
      emailToAddresses = effectiveTo.map((address) => ({ address, name: null }));
      emailCcAddresses = (dto.cc ?? []).map((address) => ({ address, name: null }));
      emailBccAddresses = (dto.bcc ?? []).map((address) => ({ address, name: null }));
      // Sanitizado no servidor mesmo sendo HTML gerado pelo nosso próprio editor (defesa em
      // profundidade, mesma política de allowlist do caminho inbound) — ver
      // `outbound-email-sanitize.ts`. Guardado em `sanitizedBodyHtml` (escopo da função) para
      // ser reaproveitado na persistência abaixo, sem sanitizar duas vezes. Anexo no envio
      // fica FORA de escopo desta rodada (upload/storage/scan antes de enviar é trabalho
      // relevante por si só) — gap deliberado, registrado aqui, não implementado pela metade.
      sanitizedBodyHtml = dto.bodyHtml ? sanitizeOutboundEmailHtml(dto.bodyHtml) : null;
      try {
        const transport = nodemailer.createTransport({
          host: resolvedIp,
          port: connection.smtpPort,
          secure: connection.smtpUseTls,
          tls: connection.smtpUseTls ? { servername: connection.smtpHost } : undefined,
          auth: { user: connection.username, pass: connection.password },
        });
        const info = await sendMail(transport, {
          from: connection.username,
          to: effectiveTo,
          cc: dto.cc && dto.cc.length > 0 ? dto.cc : undefined,
          bcc: dto.bcc && dto.bcc.length > 0 ? dto.bcc : undefined,
          subject: effectiveSubject,
          text: dto.body,
          html: sanitizedBodyHtml ?? undefined,
        });
        transport.close();
        externalMessageId = info.messageId ?? null;
        deliveryStatus = "sent";
      } catch (err) {
        throw new BadRequestException(`Não foi possível enviar o e-mail: ${describeError(err)}`);
      }
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const nowIso = new Date().toISOString();
      const preview = dto.body.length > 140 ? `${dto.body.slice(0, 140)}…` : dto.body;

      // Fase 12 ampliada: `body_html` outbound agora é persistido (antes só existia para
      // inbound, migration 0018; `sanitizedBodyHtml` já foi calculado no ramo de envio de
      // e-mail acima, null para WhatsApp/nota interna/e-mail sem rich text) — sem isto, uma
      // resposta em rich text enviada por e-mail reaparecia como texto puro ao reabrir a
      // thread no leitor.
      await trx
        .insertInto("communication_messages")
        .values({
          organization_id: tenantContext.organizationId,
          communication_id: id,
          direction: "outbound",
          kind: dto.kind,
          body: dto.body,
          body_html: sanitizedBodyHtml,
          wa_message_id: waMessageId,
          external_message_id: externalMessageId,
          delivery_status: deliveryStatus,
          author_user_id: viewer.userId,
          from_address: emailFromAddress,
          // Null de propósito: o envio real (`transport.sendMail`) usa `from:
          // connection.username` sem nome exibido — gravar um nome aqui afirmaria um
          // cabeçalho que o destinatário não recebeu. Quem escreveu continua sendo dado do
          // CRM (`author_user_id`), e é assim que a tela o mostra.
          from_name: null,
          to_addresses: emailToAddresses ? JSON.stringify(emailToAddresses) : null,
          cc_addresses: emailCcAddresses ? JSON.stringify(emailCcAddresses) : null,
          bcc_addresses: emailBccAddresses ? JSON.stringify(emailBccAddresses) : null,
          subject: emailSubject,
          sent_at: nowIso,
        })
        .execute();

      if (dto.kind === "text") {
        // doc 19 Fase 3, entregável 2: thread de e-mail sem assunto (6 das 12 existentes)
        // ganha o assunto REAL na primeira resposta que sai daqui — o dado existe, era só
        // descartado. Só quando está vazio: a regra da Fase 12 ampliada (assunto fixado na
        // criação da thread, nunca sobrescrito por resposta seguinte) continua valendo, e
        // esta condição é justamente o caso em que não há nada para preservar.
        const assuntoQueFaltava =
          communication.channel === "email" && !communication.subject && assuntoEscritoPorAlguem
            ? { subject: assuntoEscritoPorAlguem }
            : {};
        await trx
          .updateTable("communications")
          .set({
            last_message_at: nowIso,
            last_message_preview: preview,
            status: "em_atendimento",
            assignee_user_id: communication.assigneeUserId ?? viewer.userId,
            ...assuntoQueFaltava,
          })
          .where("id", "=", id)
          .execute();
      }

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }
}
