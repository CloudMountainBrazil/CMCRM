import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { whereOpportunityNotDeleted, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { isOwnRowsProfile, resolveOwnRowsViewer } from "../permissions/row-scope.js";
import {
  deleteCalendarEvent,
  insertCalendarEvent,
  updateCalendarEvent,
  type GoogleCalendarEventInput,
} from "../integrations/google/calendar-client.js";
import {
  createGoogleOAuth2Client,
  loadGoogleOAuthEnvConfig,
  refreshGoogleAccessToken,
} from "../integrations/google/oauth-client.js";
import {
  deleteGraphCalendarEvent,
  insertGraphCalendarEvent,
  updateGraphCalendarEvent,
  type GraphCalendarEventInput,
} from "../integrations/microsoft/calendar-client.js";
import {
  createMicrosoftConfidentialClient,
  loadMicrosoftOAuthEnvConfig,
  refreshMicrosoftAccessToken,
} from "../integrations/microsoft/oauth-client.js";
import { decryptSecret } from "integrations-security";
import type { CreateCalendarEventDto } from "./dto/create-calendar-event.dto.js";
import type { UpdateCalendarEventDto } from "./dto/update-calendar-event.dto.js";

/** CRM-V: o evento é visível ao dono e aos participantes, e só a eles. */
function visibleToViewer(userId: string) {
  return sql<boolean>`(owner_user_id = ${userId} or attendee_user_ids @> array[${userId}]::uuid[])`;
}

function canSee(
  row: { ownerUserId: string; attendeeUserIds: string[] | null },
  userId: string,
): boolean {
  return row.ownerUserId === userId || (row.attendeeUserIds ?? []).includes(userId);
}

/** Fora do escopo = 404 (igual ao inexistente); participante tenta escrever = 403. */
function assertOwnerWrite(
  row: { ownerUserId: string; attendeeUserIds: string[] | null },
  userId: string,
): void {
  if (!canSee(row, userId)) throw new NotFoundException("evento de calendário não encontrado");
  if (row.ownerUserId !== userId)
    throw new ForbiddenException("só o responsável pelo evento pode alterá-lo ou excluí-lo");
}

interface CalendarEventSummary {
  id: string;
  ownerUserId: string;
  /** CRM-V: usuários convidados, que veem o evento junto com o dono. */
  attendeeUserIds: string[];
  source: string;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  timezone: string;
  status: string;
  externalId: string | null;
  /** Fase 10 do doc 14 (D34) -- vinculo com o CRM, sempre derivado da oportunidade. */
  companyId: string | null;
  opportunityId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface PushTarget {
  provider: "google" | "microsoft";
  integrationConnectionId: string | null;
  calendarConnectionId: string | null;
  ownerUserId: string;
  refreshTokenEncrypted: string;
  msTenantId: string | null;
}

const ROW_COLUMNS = [
  "id",
  "owner_user_id as ownerUserId",
  "source",
  "title",
  "description",
  "location",
  "starts_at as startsAt",
  "ends_at as endsAt",
  "all_day as allDay",
  "timezone",
  "status",
  "external_id as externalId",
  "integration_connection_id as integrationConnectionId",
  "calendar_connection_id as calendarConnectionId",
  "company_id as companyId",
  "opportunity_id as opportunityId",
  "attendee_user_ids as attendeeUserIds",
  "created_at as createdAt",
  "updated_at as updatedAt",
] as const;

/**
 * Dono de `calendar_events`/leitor de `integration_connections`/`integration_calendar_connections`
 * (doc 10 §2 item 3, doc 12 Fase 11.1). Escrita real, bidirecional (decisão do proprietário do
 * produto, doc 12 §1.3 item 13): criar/editar/excluir aqui chama a API real do Google/Microsoft
 * de forma SÍNCRONA dentro do request (mesmo padrão de `CommunicationsService.sendMessage()`/
 * SMTP) — nunca finge sucesso local se o push ao provedor falhar. Chamada de rede real NUNCA
 * dentro de uma transação aberta (mesma disciplina de `imap-sync.ts`): lê o necessário numa
 * transação curta, faz a chamada de rede fora, persiste o resultado numa segunda transação
 * curta.
 *
 * Conflito de edição (evento tocado nos dois lados entre polls): resolvido por
 * "provedor é a fonte da verdade" — toda escrita (daqui ou do outro lado) atualiza o registro
 * único do provedor, e o próximo poll (Fase 11.1, `infra/temporal`) sempre sobrescreve o lado
 * local com o que o provedor tiver como `updated`/`lastModifiedDateTime` mais recente. Não há
 * fila de retry offline: se o provedor estiver indisponível no momento do push, a operação
 * inteira falha (400/502 real) e nada é persistido — o usuário tenta de novo, mesma disciplina
 * de nunca fabricar um estado "sincronizado" que não aconteceu de verdade.
 */
@Injectable()
export class CalendarEventsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async resolveViewerId(trx: Transaction<Database>, email: string): Promise<string> {
    const user = await trx
      .selectFrom("users")
      .select("id")
      .where("email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return user.id;
  }

  /**
   * CMCRM-P3-001 (Fase 3, segurança): resolve id+role do usuário autenticado para aplicar
   * recorte de posse em list/findById/update/remove — ver docstring da classe.
   */
  private async resolveViewer(
    trx: Transaction<Database>,
    email: string,
  ): Promise<{ userId: string; role: string }> {
    const user = await trx
      .selectFrom("users")
      .select(["id", "role"])
      .where("email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return { userId: user.id, role: user.role };
  }

  /** Participantes precisam ser usuários da organização (o RLS já restringe a consulta). */
  private async resolveAttendees(
    trx: Transaction<Database>,
    ids: string[] | undefined,
  ): Promise<string[]> {
    const unique = [...new Set(ids ?? [])];
    if (unique.length === 0) return [];
    const found = await trx.selectFrom("users").select("id").where("id", "in", unique).execute();
    if (found.length !== unique.length)
      throw new BadRequestException("participante informado não pertence à organização.");
    return unique;
  }

  private async resolveOrgTimezone(
    trx: Transaction<Database>,
    organizationId: string,
  ): Promise<string> {
    const org = await trx
      .selectFrom("organizations")
      .select("timezone")
      .where("id", "=", organizationId)
      .executeTakeFirstOrThrow();
    return org.timezone;
  }

  private toSummary(row: Record<string, unknown>): CalendarEventSummary {
    return {
      id: row.id as string,
      ownerUserId: row.ownerUserId as string,
      attendeeUserIds: (row.attendeeUserIds as string[] | null) ?? [],
      source: row.source as string,
      title: row.title as string,
      description: (row.description as string | null) ?? null,
      location: (row.location as string | null) ?? null,
      startsAt: new Date(row.startsAt as string).toISOString(),
      endsAt: new Date(row.endsAt as string).toISOString(),
      allDay: row.allDay as boolean,
      timezone: row.timezone as string,
      status: row.status as string,
      externalId: (row.externalId as string | null) ?? null,
      companyId: (row.companyId as string | null) ?? null,
      opportunityId: (row.opportunityId as string | null) ?? null,
      createdAt: new Date(row.createdAt as string).toISOString(),
      updatedAt: new Date(row.updatedAt as string).toISOString(),
    };
  }

  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    filter: { from?: string; to?: string; ownerUserId?: string },
  ): Promise<CalendarEventSummary[]> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const from = filter.from
        ? new Date(filter.from)
        : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const to = filter.to ? new Date(filter.to) : new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
      let builder = trx
        .selectFrom("calendar_events")
        .select(ROW_COLUMNS)
        .where("starts_at", "<", to)
        .where("ends_at", ">", from)
        .where("status", "=", "confirmado");
      // CRM-V (dono, 07/12/2026): agenda só do DONO e dos PARTICIPANTES, para todo perfil
      // (inclusive o administrador). `ownerUserId` do filtro só estreita o que já é visível.
      builder = builder.where(visibleToViewer(viewer.userId));
      if (filter.ownerUserId) builder = builder.where("owner_user_id", "=", filter.ownerUserId);
      const rows = await builder.orderBy("starts_at", "asc").limit(500).execute();
      return rows.map((r) => this.toSummary(r as unknown as Record<string, unknown>));
    });
  }

  async findById(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
  ): Promise<CalendarEventSummary> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const row = await trx
        .selectFrom("calendar_events")
        .select(ROW_COLUMNS)
        .where("id", "=", id)
        .executeTakeFirst();
      if (!row) throw new NotFoundException("evento de calendário não encontrado");
      // 404 (não 403) para não vazar a existência do evento de outro usuário. CRM-V: só o dono
      // e os participantes enxergam.
      if (!canSee(row, viewer.userId))
        throw new NotFoundException("evento de calendário não encontrado");
      return this.toSummary(row as unknown as Record<string, unknown>);
    });
  }

  /**
   * `options.requireOwnerUserId` só é passado por `create()` — onde `target` vem livre do
   * corpo da requisição (achado de segurança real, revisão independente Fase 11.1: sem essa
   * checagem, um usuário podia apontar `target.id` para a conexão pessoal de OUTRO usuário e
   * escrever na conta Google dele). `update()`/`remove()` resolvem `target` a partir da
   * conexão já gravada no evento existente (não escolhida pelo chamador) — e, desde
   * CMCRM-P3-001 (Fase 3), só chegam a este ponto depois que o controller/service já validou
   * posse do evento (dono real ou `org_admin`), então não podem mais ser usados para escrever
   * na conexão pessoal de outro usuário por essa via.
   */
  private async resolvePushTarget(
    trx: Transaction<Database>,
    target: { kind: "integration_connection" | "calendar_connection"; id: string },
    options?: { requireOwnerUserId?: string },
  ): Promise<PushTarget> {
    if (target.kind === "integration_connection") {
      const row = await trx
        .selectFrom("integration_connections")
        .select([
          "id",
          "provider",
          "status",
          "ms_tenant_id as msTenantId",
          "refresh_token_encrypted as refreshTokenEncrypted",
          "connected_by_user_id as connectedByUserId",
        ])
        .where("id", "=", target.id)
        .executeTakeFirst();
      if (!row) throw new NotFoundException("conexão Google/Microsoft não encontrada");
      if (row.status !== "conectado" || !row.refreshTokenEncrypted)
        throw new BadRequestException("conexão Google/Microsoft não está conectada");
      if (row.provider !== "google" && row.provider !== "microsoft")
        throw new BadRequestException(`provider de calendário desconhecido: ${row.provider}`);
      if (!row.connectedByUserId)
        throw new BadRequestException("conexão sem usuário responsável pelo connect");
      return {
        provider: row.provider,
        integrationConnectionId: row.id,
        calendarConnectionId: null,
        ownerUserId: row.connectedByUserId,
        refreshTokenEncrypted: row.refreshTokenEncrypted,
        msTenantId: row.msTenantId,
      };
    }
    const row = await trx
      .selectFrom("integration_calendar_connections")
      .select([
        "id",
        "status",
        "user_id as userId",
        "connected_by_user_id as connectedByUserId",
        "refresh_token_encrypted as refreshTokenEncrypted",
      ])
      .where("id", "=", target.id)
      .executeTakeFirst();
    if (!row) throw new NotFoundException("conexão Google Calendar não encontrada");
    if (row.status !== "conectado" || !row.refreshTokenEncrypted)
      throw new BadRequestException("conexão Google Calendar não está conectada");
    if (options?.requireOwnerUserId && row.userId && row.userId !== options.requireOwnerUserId)
      throw new ForbiddenException("conexão Google Calendar pessoal pertence a outro usuário.");
    const ownerUserId = row.userId ?? row.connectedByUserId;
    if (!ownerUserId) throw new BadRequestException("conexão sem usuário responsável");
    return {
      provider: "google",
      integrationConnectionId: null,
      calendarConnectionId: row.id,
      ownerUserId,
      refreshTokenEncrypted: row.refreshTokenEncrypted,
      msTenantId: null,
    };
  }

  private async pushToProvider(
    pushTarget: PushTarget,
    event: GoogleCalendarEventInput & GraphCalendarEventInput,
    op: "insert" | "update" | "delete",
    externalId?: string,
  ): Promise<{ externalId: string; externalUpdatedAt: string } | null> {
    if (pushTarget.provider === "google") {
      let config;
      try {
        config = loadGoogleOAuthEnvConfig();
      } catch (err) {
        throw new BadRequestException(
          err instanceof Error ? err.message : "Google não configurado.",
        );
      }
      const client = createGoogleOAuth2Client(config);
      try {
        await refreshGoogleAccessToken(client, decryptSecret(pushTarget.refreshTokenEncrypted));
      } catch (err) {
        throw new BadRequestException(
          `Falha ao renovar token do Google: ${err instanceof Error ? err.message : "erro desconhecido"}`,
        );
      }
      if (op === "insert") {
        const result = await insertCalendarEvent(client, event);
        return { externalId: result.externalId, externalUpdatedAt: result.updatedIso };
      }
      if (op === "update") {
        if (!externalId)
          throw new BadRequestException("externalId ausente para atualizar evento no Google.");
        const result = await updateCalendarEvent(client, externalId, event);
        return { externalId: result.externalId, externalUpdatedAt: result.updatedIso };
      }
      if (!externalId)
        throw new BadRequestException("externalId ausente para excluir evento no Google.");
      await deleteCalendarEvent(client, externalId);
      return null;
    }

    let config;
    try {
      config = loadMicrosoftOAuthEnvConfig();
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Microsoft 365 não configurado.",
      );
    }
    if (!pushTarget.msTenantId) throw new BadRequestException("conexão Microsoft sem tenant.");
    const client = createMicrosoftConfidentialClient(config, pushTarget.msTenantId);
    let accessToken: string;
    try {
      const result = await refreshMicrosoftAccessToken(
        client,
        decryptSecret(pushTarget.refreshTokenEncrypted),
      );
      if (!result?.accessToken) throw new Error("Microsoft não devolveu access token.");
      accessToken = result.accessToken;
    } catch (err) {
      throw new BadRequestException(
        `Falha ao renovar token da Microsoft: ${err instanceof Error ? err.message : "erro desconhecido"}`,
      );
    }
    if (op === "insert") {
      const result = await insertGraphCalendarEvent(accessToken, event);
      return { externalId: result.externalId, externalUpdatedAt: result.updatedIso };
    }
    if (op === "update") {
      if (!externalId)
        throw new BadRequestException("externalId ausente para atualizar evento na Microsoft.");
      const result = await updateGraphCalendarEvent(accessToken, externalId, event);
      return { externalId: result.externalId, externalUpdatedAt: result.updatedIso };
    }
    if (!externalId)
      throw new BadRequestException("externalId ausente para excluir evento na Microsoft.");
    await deleteGraphCalendarEvent(accessToken, externalId);
    return null;
  }

  async create(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: CreateCalendarEventDto,
  ): Promise<CalendarEventSummary> {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt.getTime() <= startsAt.getTime())
      throw new BadRequestException("a data de término precisa ser depois da data de início.");

    const { viewerId, timezone, pushTarget, attendeeUserIds } = await withTenant(
      this.db,
      tenantContext,
      async (trx) => {
        const viewerId = await this.resolveViewerId(trx, viewerEmail);
        const timezone =
          dto.timezone ?? (await this.resolveOrgTimezone(trx, tenantContext.organizationId));
        const pushTarget = dto.target
          ? await this.resolvePushTarget(trx, dto.target, { requireOwnerUserId: viewerId })
          : null;
        const attendeeUserIds = await this.resolveAttendees(trx, dto.attendeeUserIds);
        return { viewerId, timezone, pushTarget, attendeeUserIds };
      },
    );

    const eventInput = {
      title: dto.title,
      description: dto.description ?? null,
      location: dto.location ?? null,
      startsAt,
      endsAt,
      allDay: dto.allDay ?? false,
      timezone,
    };

    let source = "manual";
    let externalId: string | null = null;
    let externalUpdatedAt: string | null = null;
    let ownerUserId = viewerId;
    let integrationConnectionId: string | null = null;
    let calendarConnectionId: string | null = null;

    if (pushTarget) {
      const pushed = await this.pushToProvider(pushTarget, eventInput, "insert");
      if (!pushed)
        throw new BadRequestException(
          "provedor não devolveu confirmação real de criação do evento.",
        );
      source = pushTarget.provider;
      externalId = pushed.externalId;
      externalUpdatedAt = pushed.externalUpdatedAt;
      ownerUserId = pushTarget.ownerUserId;
      integrationConnectionId = pushTarget.integrationConnectionId;
      calendarConnectionId = pushTarget.calendarConnectionId;
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      const id = randomUUID();
      await trx
        .insertInto("calendar_events")
        .values({
          id,
          organization_id: tenantContext.organizationId,
          owner_user_id: ownerUserId,
          source,
          integration_connection_id: integrationConnectionId,
          calendar_connection_id: calendarConnectionId,
          external_id: externalId,
          external_updated_at: externalUpdatedAt,
          title: dto.title,
          description: dto.description ?? null,
          location: dto.location ?? null,
          starts_at: startsAt.toISOString(),
          ends_at: endsAt.toISOString(),
          all_day: dto.allDay ?? false,
          timezone,
          attendee_user_ids: attendeeUserIds.filter((u) => u !== ownerUserId),
        })
        .execute();
      const row = await trx
        .selectFrom("calendar_events")
        .select(ROW_COLUMNS)
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      return this.toSummary(row as unknown as Record<string, unknown>);
    });
  }

  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: UpdateCalendarEventDto,
  ): Promise<CalendarEventSummary> {
    const existing = await withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const row = await trx
        .selectFrom("calendar_events")
        .select([
          "id",
          "owner_user_id as ownerUserId",
          "attendee_user_ids as attendeeUserIds",
          "source",
          "external_id as externalId",
          "integration_connection_id as integrationConnectionId",
          "calendar_connection_id as calendarConnectionId",
          "title",
          "description",
          "location",
          "starts_at as startsAt",
          "ends_at as endsAt",
          "all_day as allDay",
          "timezone",
        ])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!row) throw new NotFoundException("evento de calendário não encontrado");
      // CMCRM-P3-001 + CRM-V: reescrever o evento reescreve o Google/Outlook PESSOAL do dono,
      // então só o dono escreve (nem o administrador). Quem não vê = 404; participante = 403.
      assertOwnerWrite(row, viewer.userId);
      let pushTarget: PushTarget | null = null;
      if (row.source !== "manual") {
        const kind = row.integrationConnectionId
          ? ("integration_connection" as const)
          : ("calendar_connection" as const);
        const connectionId = row.integrationConnectionId ?? row.calendarConnectionId;
        if (!connectionId)
          throw new BadRequestException(
            "evento sincronizado sem conexão associada — dado inconsistente.",
          );
        pushTarget = await this.resolvePushTarget(trx, { kind, id: connectionId });
      }
      // Fase 10 do doc 14 (D34) — resolve o vínculo de oportunidade NA mesma transação (não é
      // I/O externo, sem motivo para sair dela como o push ao provedor). `companyId` nunca é
      // aceito do chamador: é sempre a `opportunities.company_id` real da oportunidade
      // vinculada — nunca pode divergir.
      let opportunityLink: { opportunityId: string | null; companyId: string | null } | undefined;
      if (dto.opportunityId !== undefined) {
        if (dto.opportunityId === null) {
          opportunityLink = { opportunityId: null, companyId: null };
        } else {
          // CRM-B2: Executivo/Visualizador só vinculam oportunidade do próprio escopo.
          const ownViewer = await resolveOwnRowsViewer(trx, viewerEmail);
          const opportunity = await trx
            .selectFrom("opportunities")
            .select(["id", "company_id as companyId"])
            .where("id", "=", dto.opportunityId)
            .$if(ownViewer !== null && isOwnRowsProfile(ownViewer), (qb) =>
              qb.where("owner_user_id", "=", ownViewer!.userId),
            )
            .$call(whereOpportunityNotDeleted)
            .executeTakeFirst();
          if (!opportunity)
            throw new BadRequestException("oportunidade não encontrada nesta organização.");
          opportunityLink = { opportunityId: opportunity.id, companyId: opportunity.companyId };
        }
      }
      const attendeeUserIds =
        dto.attendeeUserIds === undefined
          ? undefined
          : await this.resolveAttendees(trx, dto.attendeeUserIds);
      return { row, pushTarget, opportunityLink, attendeeUserIds };
    });

    const merged = {
      title: dto.title ?? existing.row.title,
      description: dto.description !== undefined ? dto.description : existing.row.description,
      location: dto.location !== undefined ? dto.location : existing.row.location,
      startsAt: dto.startsAt ? new Date(dto.startsAt) : new Date(existing.row.startsAt),
      endsAt: dto.endsAt ? new Date(dto.endsAt) : new Date(existing.row.endsAt),
      allDay: dto.allDay ?? existing.row.allDay,
      timezone: dto.timezone ?? existing.row.timezone,
    };
    if (merged.endsAt.getTime() <= merged.startsAt.getTime())
      throw new BadRequestException("a data de término precisa ser depois da data de início.");

    let externalUpdatedAt: string | null = null;
    if (existing.pushTarget) {
      if (!existing.row.externalId)
        throw new BadRequestException("evento sincronizado sem external_id — dado inconsistente.");
      const pushed = await this.pushToProvider(
        existing.pushTarget,
        merged,
        "update",
        existing.row.externalId,
      );
      externalUpdatedAt = pushed?.externalUpdatedAt ?? null;
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("calendar_events")
        .set({
          title: merged.title,
          description: merged.description,
          location: merged.location,
          starts_at: merged.startsAt.toISOString(),
          ends_at: merged.endsAt.toISOString(),
          all_day: merged.allDay,
          timezone: merged.timezone,
          ...(externalUpdatedAt ? { external_updated_at: externalUpdatedAt } : {}),
          ...(existing.attendeeUserIds !== undefined
            ? {
                attendee_user_ids: existing.attendeeUserIds.filter(
                  (u) => u !== existing.row.ownerUserId,
                ),
              }
            : {}),
          ...(existing.opportunityLink !== undefined
            ? {
                opportunity_id: existing.opportunityLink.opportunityId,
                company_id: existing.opportunityLink.companyId,
              }
            : {}),
        })
        .where("id", "=", id)
        .execute();
      const row = await trx
        .selectFrom("calendar_events")
        .select(ROW_COLUMNS)
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      return this.toSummary(row as unknown as Record<string, unknown>);
    });
  }

  async remove(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
  ): Promise<{ id: string }> {
    const existing = await withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const row = await trx
        .selectFrom("calendar_events")
        .select([
          "id",
          "owner_user_id as ownerUserId",
          "attendee_user_ids as attendeeUserIds",
          "source",
          "external_id as externalId",
          "integration_connection_id as integrationConnectionId",
          "calendar_connection_id as calendarConnectionId",
        ])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!row) throw new NotFoundException("evento de calendário não encontrado");
      // CMCRM-P3-001 + CRM-V: só o dono apaga (apaga de verdade no Google/Outlook dele).
      assertOwnerWrite(row, viewer.userId);
      let pushTarget: PushTarget | null = null;
      if (row.source !== "manual") {
        const kind = row.integrationConnectionId
          ? ("integration_connection" as const)
          : ("calendar_connection" as const);
        const connectionId = row.integrationConnectionId ?? row.calendarConnectionId;
        if (!connectionId)
          throw new BadRequestException(
            "evento sincronizado sem conexão associada — dado inconsistente.",
          );
        pushTarget = await this.resolvePushTarget(trx, { kind, id: connectionId });
      }
      return { row, pushTarget };
    });

    if (existing.pushTarget && existing.row.externalId) {
      await this.pushToProvider(
        existing.pushTarget,
        {
          title: "",
          description: null,
          location: null,
          startsAt: new Date(),
          endsAt: new Date(),
          allDay: false,
          timezone: "UTC",
        },
        "delete",
        existing.row.externalId,
      );
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      await trx.deleteFrom("calendar_events").where("id", "=", id).execute();
      return { id };
    });
  }
}
