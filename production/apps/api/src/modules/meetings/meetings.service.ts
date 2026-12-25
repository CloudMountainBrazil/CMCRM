import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { CompaniesService } from "../companies/companies.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { putObject, buildStorageKey } from "../documents/storage/filesystem-storage.js";
import type { CreateMeetingDto } from "./dto/create-meeting.dto.js";
import type { UpdateMeetingDto } from "./dto/update-meeting.dto.js";
import { MeetingsTemporalClientService } from "./meetings-temporal-client.service.js";
import { assertSemConflitoDeEdicao } from "../shared/conflito-de-edicao.js";
import { assertNotArchived, assertOrgAdminForUnarchive } from "../permissions/archive.js";
import { isOwnRowsProfile } from "../permissions/row-scope.js";

interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

const DETAIL_COLUMNS = [
  "meetings.id",
  "meetings.title",
  "meetings.kind",
  // Fase 7 do doc 14 (migration 0057) — 'reuniao' | 'nota_voz', ortogonal a `kind` acima.
  "meetings.record_kind as recordKind",
  "meetings.scheduled_at as scheduledAt",
  "meetings.attendee_names as attendeeNames",
  "meetings.status",
  "meetings.company_id as companyId",
  "company.name as companyName",
  "meetings.opportunity_id as opportunityId",
  "opportunity.name as opportunityName",
  "meetings.recording_storage_key as recordingStorageKey",
  "meetings.transcript_text as transcriptText",
  "meetings.transcript_provider as transcriptProvider",
  "meetings.briefing_summary as briefingSummary",
  "meetings.briefing_action_items as briefingActionItems",
  "meetings.processing_error as processingError",
  "meetings.created_by_user_id as createdByUserId",
  "creator.name as createdByUserName",
  "meetings.created_at as createdAt",
  "meetings.updated_at as updatedAt",
  "meetings.archived_at as archivedAt",
] as const;

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente (copiar .env.example para .env)");
  return root;
}

/**
 * Dona de `meetings` (doc 10 §2 item 3, Fase 6). Registro real + upload real de gravação
 * (storage local, mesmo mecanismo de `documents`) + processamento real (transcrição +
 * briefing) delegado ao Temporal (`MeetingsTemporalClientService`). Vínculos com
 * empresa/oportunidade validados via serviço dono. Recorte por posse DIRETA
 * (`created_by_user_id`), mesmo padrão de `activities`/`tasks`/`documents`.
 */
@Injectable()
export class MeetingsService {
  private static readonly MAX_RECORDING_BYTES = 10 * 1024 * 1024;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(MeetingsTemporalClientService) private readonly temporal: MeetingsTemporalClientService,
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
      return sql<boolean>`meetings.created_by_user_id in (select id from users where team_id in (${sql.join(teamIds)}))`;
    }
    if (viewer.profileSlug === "pre-vendas") {
      return sql<boolean>`meetings.created_by_user_id = ${viewer.userId}`;
    }
    // `data_scope` legacy (perfil de antes da migration 0122) mantém a visão da organização;
    // `own`, e usuário sem perfil, só enxergam o que é seu (decisão do dono, 18/11/2026).
    if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
    return sql<boolean>`meetings.created_by_user_id = ${viewer.userId}`;
  }

  private selectDetail(trx: Transaction<Database>, id?: string) {
    let builder = trx
      .selectFrom("meetings")
      .leftJoin("companies as company", "company.id", "meetings.company_id")
      .leftJoin("opportunities as opportunity", "opportunity.id", "meetings.opportunity_id")
      .leftJoin("users as creator", "creator.id", "meetings.created_by_user_id")
      .select(DETAIL_COLUMNS);
    if (id) builder = builder.where("meetings.id", "=", id);
    return builder;
  }

  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    filter: {
      companyId?: string;
      opportunityId?: string;
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde reunião arquivada. */
      includeArchived?: boolean;
    },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      if (!filter.includeArchived) builder = builder.where("meetings.archived_at", "is", null);
      if (filter.companyId) builder = builder.where("meetings.company_id", "=", filter.companyId);
      if (filter.opportunityId)
        builder = builder.where("meetings.opportunity_id", "=", filter.opportunityId);
      return builder.orderBy("meetings.scheduled_at", "desc").limit(200).execute();
    });
  }

  /**
   * "Agenda de hoje" real de Meu Dia (TodayPage, Fase 4 deixou o placeholder "Disponível na
   * Fase 6") — janela do dia corrente em UTC (simplificação registrada: `organizations.
   * timezone` ainda não é aplicado na conversão, mesmo padrão de "não fabricar recorte sem
   * caso de uso testável" já usado em fases anteriores; revisitar se o fuso divergente virar
   * problema real).
   */
  async listToday(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx)
        .where(
          sql<boolean>`meetings.scheduled_at >= date_trunc('day', now()) and meetings.scheduled_at < date_trunc('day', now()) + interval '1 day'`,
        )
        // D-ARQUIVAR (decisão do dono, 09/11/2026) — reunião arquivada some de Meu Dia.
        .where("meetings.archived_at", "is", null);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      return builder.orderBy("meetings.scheduled_at", "asc").execute();
    });
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const meeting = await builder.executeTakeFirst();
      if (!meeting) throw new NotFoundException("reunião não encontrada");
      return meeting;
    });
  }

  /**
   * Fase 7 do doc 14 — comparação de dupla análise (`readai_meetings.has_dual_analysis`,
   * `ReadAiService.match`): quando o CMCRM já tinha processado a reunião internamente E o
   * Read.ai também mandou a dele para a MESMA linha (`meeting_id`), as duas análises convivem
   * — nunca uma sobrescreve a outra (decisão registrada em `read-ai.service.ts`). 404 honesto
   * quando não existe dupla análise para esta reunião, nunca um objeto vazio fingindo que tem.
   */
  async getReadaiComparison(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      // Mesmo escopo de visibilidade de `findById` — 404 se a reunião não existe ou está fora
      // do perfil do viewer, antes de revelar se há dado do Read.ai para ela.
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const meeting = await builder.executeTakeFirst();
      if (!meeting) throw new NotFoundException("reunião não encontrada");

      const readai = await trx
        .selectFrom("readai_meetings")
        .select([
          "id",
          "summary",
          "action_items as actionItems",
          "participants",
          "topics",
          "received_at as receivedAt",
        ])
        .where("meeting_id", "=", id)
        .where("has_dual_analysis", "=", true)
        .executeTakeFirst();
      if (!readai) {
        throw new NotFoundException("esta reunião não tem dupla análise (CMCRM + Read.ai)");
      }

      return {
        meetingId: id,
        cmcrm: {
          summary: meeting.briefingSummary,
          actionItems: meeting.briefingActionItems ?? [],
        },
        readai: {
          summary: readai.summary,
          actionItems: Array.isArray(readai.actionItems) ? readai.actionItems : [],
          participants: Array.isArray(readai.participants) ? readai.participants : [],
          topics: Array.isArray(readai.topics) ? readai.topics : [],
          receivedAt: readai.receivedAt,
        },
      };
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
    await withTenant(this.db, tenantContext, (trx) =>
      assertNotArchived(trx, "companies", companyId, "a empresa"),
    );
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

  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateMeetingDto) {
    if (dto.companyId) await this.assertCompanyRef(tenantContext, viewerEmail, dto.companyId);
    if (dto.opportunityId)
      await this.assertOpportunityRef(tenantContext, viewerEmail, dto.opportunityId);

    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const id = randomUUID();
      await trx
        .insertInto("meetings")
        .values({
          id,
          organization_id: tenantContext.organizationId,
          title: dto.title,
          kind: dto.kind,
          company_id: dto.companyId ?? null,
          opportunity_id: dto.opportunityId ?? null,
          scheduled_at: dto.scheduledAt,
          attendee_names: dto.attendeeNames ?? [],
          status: "agendada",
          created_by_user_id: viewer.userId,
        })
        .execute();
      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }

  /**
   * Edição (assunto, data/hora, participantes) e D-ARQUIVAR (sem rota `DELETE`). Mesmo escopo
   * da leitura: fora dele é 404. Reunião arquivada não se edita. `true` arquiva sem condição;
   * `false` desarquiva, restrito ao Administrador da Organização. O CMCRM não manda convite
   * de reunião (quem sincroniza agenda externa é `calendar-events`), então não há o que reenviar.
   */
  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: UpdateMeetingDto,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existingBuilder = trx
        .selectFrom("meetings")
        .select(["id", "archived_at as archivedAt", "updated_at as updatedAt"])
        .where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.forUpdate().executeTakeFirst();
      if (!existing) throw new NotFoundException("reunião não encontrada");
      assertSemConflitoDeEdicao(existing.updatedAt, dto.expectedUpdatedAt);

      if (dto.archived === false && existing.archivedAt) {
        await assertOrgAdminForUnarchive(trx, viewerEmail);
      }

      const edits = {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.scheduledAt !== undefined ? { scheduled_at: dto.scheduledAt } : {}),
        ...(dto.attendeeNames !== undefined ? { attendee_names: dto.attendeeNames } : {}),
      };
      if (existing.archivedAt && Object.keys(edits).length > 0) {
        throw new ConflictException("reunião arquivada não é editada — desarquive antes");
      }

      const changes = {
        ...edits,
        ...(dto.archived !== undefined
          ? { archived_at: dto.archived ? new Date().toISOString() : null }
          : {}),
      };
      // Salvar sem mudar nada: `update` sem coluna é erro de SQL.
      if (Object.keys(changes).length > 0) {
        await trx.updateTable("meetings").set(changes).where("id", "=", id).execute();
      }

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }

  /**
   * Upload real de gravação + início real do processamento (transcrição + briefing) via
   * Temporal — prova de ponta a ponta do critério backend-first (doc 10 §3 Fase 6): o
   * `client.start` aqui não espera a pipeline terminar, o worker (processo separado) continua
   * mesmo se este request/aba morrer logo em seguida.
   */
  async uploadRecording(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    input: { fileName: string; declaredMimeType: string; data: Buffer },
  ) {
    if (input.data.length === 0) throw new BadRequestException("arquivo vazio");
    if (input.data.length > MeetingsService.MAX_RECORDING_BYTES)
      throw new BadRequestException(
        `arquivo excede o limite de ${MeetingsService.MAX_RECORDING_BYTES} bytes`,
      );

    const meeting = await this.findById(tenantContext, viewerEmail, id);
    // CMCRM-P3-003 (Fase 3, segurança — Alto): mesmo achado de `DocumentsService.upload` --
    // nome de arquivo do cliente nunca deve virar segmento de path de storage.
    const storageKey = buildStorageKey("meetings", id);
    await putObject(getStorageRoot(), {
      organizationId: tenantContext.organizationId,
      key: storageKey,
      data: input.data,
      declaredMimeType: input.declaredMimeType,
    });

    const updated = await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("meetings")
        .set({
          recording_storage_key: storageKey,
          recording_declared_mime_type: input.declaredMimeType,
          status: "processando",
        })
        .where("id", "=", id)
        .execute();
      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });

    await this.temporal.startProcessing({
      organizationId: tenantContext.organizationId,
      meetingId: id,
      storageKey,
      declaredMimeType: input.declaredMimeType,
      title: meeting.title,
      attendeeNames: meeting.attendeeNames,
    });

    return updated;
  }

  /**
   * Fase 7 do doc 14 — `POST /opportunities/:id/voice-note`: nota de voz reusa o MESMO pipeline
   * de reunião (scan ClamAV → transcrição → briefing → persistência → agora também dispara o
   * agente `reunioes`, `triggerMeetingAgentRun` em `activities.ts`). Reaproveita ao máximo o
   * código de `uploadRecording` acima — a única diferença real é que a linha de `meetings` e o
   * upload acontecem NA MESMA chamada, em vez de dois requests separados (criar reunião, depois
   * anexar gravação), porque uma nota de voz não tem convidados/agenda prévia para justificar
   * dois passos.
   *
   * `kind: 'interna'` (decisão desta fase, documentada aqui): é o próprio vendedor gravando
   * sozinho, nunca uma reunião com o cliente presente — `record_kind: 'nota_voz'` é o campo que
   * de fato distingue o registro no pipeline/relatórios.
   */
  async createVoiceNote(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
    input: { fileName: string; declaredMimeType: string; data: Buffer },
  ) {
    if (input.data.length === 0) throw new BadRequestException("arquivo vazio");
    if (input.data.length > MeetingsService.MAX_RECORDING_BYTES)
      throw new BadRequestException(
        `arquivo excede o limite de ${MeetingsService.MAX_RECORDING_BYTES} bytes`,
      );

    // Confirma que a oportunidade existe e está no escopo do viewer (404/403 real, mesmo
    // caminho de `assertOpportunityRef`) — e é daqui que vem `companyId`, herdado da
    // oportunidade (nota de voz não tem empresa própria digitada pelo usuário).
    const opportunity = await this.opportunities.findById(
      tenantContext,
      viewerEmail,
      opportunityId,
    );

    const created = await withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const id = randomUUID();
      const title = `Nota de voz — ${new Date().toLocaleDateString("pt-BR")}`;
      await trx
        .insertInto("meetings")
        .values({
          id,
          organization_id: tenantContext.organizationId,
          title,
          kind: "interna",
          record_kind: "nota_voz",
          company_id: opportunity.companyId ?? null,
          opportunity_id: opportunityId,
          scheduled_at: new Date().toISOString(),
          attendee_names: [],
          status: "processando",
          created_by_user_id: viewer.userId,
        })
        .execute();
      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });

    const storageKey = buildStorageKey("meetings", created.id);
    await putObject(getStorageRoot(), {
      organizationId: tenantContext.organizationId,
      key: storageKey,
      data: input.data,
      declaredMimeType: input.declaredMimeType,
    });

    const updated = await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("meetings")
        .set({
          recording_storage_key: storageKey,
          recording_declared_mime_type: input.declaredMimeType,
        })
        .where("id", "=", created.id)
        .execute();
      return this.selectDetail(trx, created.id).executeTakeFirstOrThrow();
    });

    await this.temporal.startProcessing({
      organizationId: tenantContext.organizationId,
      meetingId: created.id,
      storageKey,
      declaredMimeType: input.declaredMimeType,
      title: created.title,
      attendeeNames: [],
    });

    return updated;
  }
}
