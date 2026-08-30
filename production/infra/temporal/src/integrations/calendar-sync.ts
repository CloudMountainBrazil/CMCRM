import { randomUUID } from "node:crypto";
import { google, type calendar_v3 } from "googleapis";
import type { Kysely } from "kysely";
import { withTenant, type Database } from "db";
import { decryptSecret } from "integrations-security";
import { createGoogleOAuth2Client, loadGoogleOAuthEnvConfig, refreshGoogleAccessToken } from "./google-adapter.js";
import { createMicrosoftConfidentialClient, loadMicrosoftOAuthEnvConfig, refreshMicrosoftAccessToken } from "./microsoft-adapter.js";

/**
 * Fase 11.1 (doc 12): primeira sincronização REAL (leitura) de evento de calendário — até aqui
 * só existia o watch/subscription (registro de webhook, sem consumir o resultado). Duplicado
 * deliberadamente de `apps/api/.../google/calendar-client.ts`/`microsoft/calendar-client.ts`
 * (mesmo motivo de `google-adapter.ts`/`imap-sync.ts`: `infra-temporal` não consome `apps/api`).
 *
 * Decisão de mecanismo (dimensionada ao abrir esta fase, doc 12 §6): SCHEDULE-BASED POLLING
 * (mesmo desenho de `runImapPoll`), não o watch/webhook já esboçado (`watchCalendar`/Graph
 * subscriptions) — ambos exigem um túnel HTTPS público (`GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL`/
 * `MS_GRAPH_NOTIFICATION_PUBLIC_URL`) inexistente neste ambiente de dev, mesmo motivo real que
 * já levou a Fase 12 (e-mail) a validar ponta a ponta por polling em vez de webhook. O
 * watch/subscription existente continua vivo (renovação real, Fase 7) para quando um túnel
 * público existir — não foi removido, só não é o caminho testável hoje.
 *
 * Sincronização incremental REAL (não um re-list ingênuo da janela): `nextSyncToken` (Google) /
 * `@odata.deltaLink` (Microsoft `calendarView/delta`) persistidos em
 * `integration_connections.calendar_sync_cursor` / `integration_calendar_connections.sync_cursor`
 * — isso é o que torna exclusão no provedor detectável (Google devolve `status: 'cancelled'`,
 * Microsoft devolve `@removed`) sem precisar re-varrer tudo a cada poll.
 */

export interface CalendarSyncSource {
  provider: "google" | "microsoft";
  organizationId: string;
  ownerUserId: string;
  refreshTokenEncrypted: string;
  syncCursor: string | null;
  /** Só para `provider: "microsoft"`. */
  msTenantId?: string | null;
  connectionRef: { integrationConnectionId: string | null; calendarConnectionId: string | null };
}

export interface CalendarSyncResult {
  eventsUpserted: number;
  eventsRemoved: number;
  nextCursor: string | null;
  status: "conectado" | "erro";
  errorMessage: string | null;
}

interface NormalizedRemoteEvent {
  externalId: string;
  updatedIso: string;
  cancelled: boolean;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  timezone: string;
}

async function upsertOrRemove(db: Kysely<Database>, source: CalendarSyncSource, event: NormalizedRemoteEvent): Promise<"upserted" | "removed" | "skipped"> {
  return withTenant(db, { organizationId: source.organizationId }, async (trx) => {
    const connectionColumn = source.connectionRef.integrationConnectionId ? "integration_connection_id" : "calendar_connection_id";
    const connectionId = source.connectionRef.integrationConnectionId ?? source.connectionRef.calendarConnectionId;
    if (!connectionId) return "skipped";

    const existing = await trx.selectFrom("calendar_events").select(["id", "external_updated_at as externalUpdatedAt"]).where(connectionColumn, "=", connectionId).where("external_id", "=", event.externalId).executeTakeFirst();

    if (event.cancelled) {
      if (!existing) return "skipped";
      await trx.deleteFrom("calendar_events").where("id", "=", existing.id).execute();
      return "removed";
    }

    // Fonte da verdade é sempre o provedor (doc 12 §6, conflito de edição) — só pula se JÁ
    // tivermos exatamente este `updated`, nunca compara "mais novo que quê" no sentido inverso
    // (o provedor é quem decide o que é mais novo, não este poll).
    if (existing?.externalUpdatedAt && new Date(existing.externalUpdatedAt).toISOString() === event.updatedIso) return "skipped";

    const values = {
      organization_id: source.organizationId,
      owner_user_id: source.ownerUserId,
      source: source.provider,
      integration_connection_id: source.connectionRef.integrationConnectionId,
      calendar_connection_id: source.connectionRef.calendarConnectionId,
      external_id: event.externalId,
      external_updated_at: event.updatedIso,
      title: event.title,
      description: event.description,
      location: event.location,
      starts_at: event.startsAt.toISOString(),
      ends_at: event.endsAt.toISOString(),
      all_day: event.allDay,
      timezone: event.timezone,
      status: "confirmado",
    };

    if (existing) {
      await trx.updateTable("calendar_events").set(values).where("id", "=", existing.id).execute();
    } else {
      await trx.insertInto("calendar_events").values({ id: randomUUID(), ...values }).execute();
    }
    return "upserted";
  });
}

export async function syncGoogleCalendarSource(db: Kysely<Database>, source: CalendarSyncSource): Promise<CalendarSyncResult> {
  let eventsUpserted = 0;
  let eventsRemoved = 0;
  const config = loadGoogleOAuthEnvConfig();
  const client = createGoogleOAuth2Client(config);
  try {
    await refreshGoogleAccessToken(client, decryptSecret(source.refreshTokenEncrypted));
  } catch (err) {
    return { eventsUpserted: 0, eventsRemoved: 0, nextCursor: source.syncCursor, status: "erro", errorMessage: err instanceof Error ? err.message : "falha ao renovar token do Google." };
  }
  const calendar = google.calendar({ version: "v3", auth: client });

  async function runList(syncToken: string | undefined): Promise<{ items: calendar_v3.Schema$Event[]; nextSyncToken: string | null }> {
    const items: calendar_v3.Schema$Event[] = [];
    let pageToken: string | undefined;
    let nextSyncToken: string | null = null;
    do {
      const response = await calendar.events.list({
        calendarId: "primary",
        singleEvents: true,
        showDeleted: Boolean(syncToken),
        syncToken,
        pageToken,
        // Só usado na primeira sincronização (sem syncToken ainda) — janela real razoável
        // (mesmo espírito do `since` de 24h do IMAP, mas mais larga porque calendário tem
        // compromissos futuros reais que importam desde já).
        timeMin: syncToken ? undefined : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      });
      items.push(...(response.data.items ?? []));
      pageToken = response.data.nextPageToken ?? undefined;
      if (response.data.nextSyncToken) nextSyncToken = response.data.nextSyncToken;
    } while (pageToken);
    return { items, nextSyncToken };
  }

  let result: { items: calendar_v3.Schema$Event[]; nextSyncToken: string | null };
  try {
    result = await runList(source.syncCursor ?? undefined);
  } catch (err) {
    const status = (err as { code?: string | number; response?: { status?: number } })?.response?.status ?? Number((err as { code?: string | number })?.code);
    if (status === 410) {
      // syncToken inválido/expirado (Google, doc real da API) — só saída real é resincronizar
      // do zero; deleções que aconteceram durante o intervalo em que o token era inválido não
      // são detectáveis retroativamente (limitação real e documentada do próprio Google).
      try {
        result = await runList(undefined);
      } catch (fullSyncErr) {
        return { eventsUpserted: 0, eventsRemoved: 0, nextCursor: null, status: "erro", errorMessage: fullSyncErr instanceof Error ? fullSyncErr.message : "falha na ressincronização completa do Google Calendar." };
      }
    } else {
      return { eventsUpserted: 0, eventsRemoved: 0, nextCursor: source.syncCursor, status: "erro", errorMessage: err instanceof Error ? err.message : "falha ao listar eventos do Google Calendar." };
    }
  }

  for (const raw of result.items) {
    try {
      if (!raw.id || !raw.updated) continue;
      const cancelled = raw.status === "cancelled";
      const normalized: NormalizedRemoteEvent = {
        externalId: raw.id,
        updatedIso: raw.updated,
        cancelled,
        title: raw.summary ?? "(sem título)",
        description: raw.description ?? null,
        location: raw.location ?? null,
        startsAt: new Date(raw.start?.dateTime ?? raw.start?.date ?? raw.updated),
        endsAt: new Date(raw.end?.dateTime ?? raw.end?.date ?? raw.updated),
        allDay: Boolean(raw.start?.date && !raw.start?.dateTime),
        timezone: raw.start?.timeZone ?? "UTC",
      };
      const outcome = await upsertOrRemove(db, source, normalized);
      if (outcome === "upserted") eventsUpserted += 1;
      if (outcome === "removed") eventsRemoved += 1;
    } catch (perEventErr) {
      // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring -- o primeiro argumento e um template literal JA interpolado, sem nenhum especificador de formato; o segundo argumento e separado de proposito, para o Node imprimir o erro como valor e nao concatenado na mensagem.
      console.error(`[calendar-sync] falha ao processar evento Google ${raw.id} da conexão:`, perEventErr instanceof Error ? perEventErr.message : perEventErr);
    }
  }

  return { eventsUpserted, eventsRemoved, nextCursor: result.nextSyncToken ?? source.syncCursor, status: "conectado", errorMessage: null };
}

const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";

interface GraphCalendarViewDeltaResponse {
  value: Array<Record<string, unknown>>;
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
}

export async function syncMicrosoftCalendarSource(db: Kysely<Database>, source: CalendarSyncSource): Promise<CalendarSyncResult> {
  if (!source.msTenantId) return { eventsUpserted: 0, eventsRemoved: 0, nextCursor: source.syncCursor, status: "erro", errorMessage: "conexão Microsoft sem tenant." };
  const config = loadMicrosoftOAuthEnvConfig();
  const client = createMicrosoftConfidentialClient(config, source.msTenantId);
  let accessToken: string;
  try {
    const refreshed = await refreshMicrosoftAccessToken(client, decryptSecret(source.refreshTokenEncrypted));
    accessToken = refreshed.accessToken;
  } catch (err) {
    return { eventsUpserted: 0, eventsRemoved: 0, nextCursor: source.syncCursor, status: "erro", errorMessage: err instanceof Error ? err.message : "falha ao renovar token da Microsoft." };
  }

  // `calendarView/delta` (não `events/delta`): já devolve ocorrências de eventos recorrentes
  // expandidas dentro da janela (doc real do Graph) — recorrência fora da janela sincronizada
  // fica de fora, gap real registrado no doc 12 §6 (ciclo de vida completo de recorrência não
  // cabe nesta fase).
  const now = new Date();
  const windowStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const windowEnd = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString();
  const initialUrl = `${GRAPH_BASE_URL}/me/calendarview/delta?startDateTime=${encodeURIComponent(windowStart)}&endDateTime=${encodeURIComponent(windowEnd)}`;

  // Achado da revisão de segurança independente desta fase: `@odata.deltaLink`/`@odata.nextLink`
  // persistidos (`calendar_sync_cursor`/`sync_cursor`) viram a próxima URL de `fetch` com o
  // Bearer token real anexado — hoje só a própria Microsoft escreve esse valor (resposta HTTPS
  // real, nenhum endpoint aceita esse campo de fora), mas validar o host antes de reutilizar é
  // defesa em profundidade real e barata contra um cenário futuro de escrita indevida na coluna
  // vazando o access token para um host arbitrário.
  function assertGraphHost(candidate: string): string {
    const parsed = new URL(candidate);
    if (parsed.hostname !== "graph.microsoft.com") throw new Error(`cursor de sincronização do Microsoft Graph aponta para host inesperado: ${parsed.hostname}`);
    return candidate;
  }

  let url = source.syncCursor ? assertGraphHost(source.syncCursor) : initialUrl;
  const items: Array<Record<string, unknown>> = [];
  let nextDeltaLink: string | null = null;
  try {
    do {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'outlook.timezone="UTC"' } });
      if (!response.ok) {
        if (response.status === 410) {
          // deltaLink inválido — mesma disciplina do Google: resincroniza do zero.
          url = initialUrl;
          items.length = 0;
          continue;
        }
        const bodyText = await response.text().catch(() => "");
        throw new Error(`Microsoft Graph respondeu ${response.status}: ${bodyText}`);
      }
      const page = (await response.json()) as GraphCalendarViewDeltaResponse;
      items.push(...page.value);
      if (page["@odata.deltaLink"]) nextDeltaLink = page["@odata.deltaLink"];
      url = page["@odata.nextLink"] ? assertGraphHost(page["@odata.nextLink"]) : "";
    } while (url);
  } catch (err) {
    return { eventsUpserted: 0, eventsRemoved: 0, nextCursor: source.syncCursor, status: "erro", errorMessage: err instanceof Error ? err.message : "falha ao sincronizar Microsoft Graph Calendar." };
  }

  let eventsUpserted = 0;
  let eventsRemoved = 0;
  for (const raw of items) {
    try {
      const id = raw.id as string | undefined;
      if (!id) continue;
      const removed = "@removed" in raw;
      if (removed) {
        const outcome = await upsertOrRemove(db, source, { externalId: id, updatedIso: new Date().toISOString(), cancelled: true, title: "", description: null, location: null, startsAt: new Date(), endsAt: new Date(), allDay: false, timezone: "UTC" });
        if (outcome === "removed") eventsRemoved += 1;
        continue;
      }
      const lastModified = raw.lastModifiedDateTime as string | undefined;
      const subject = (raw.subject as string | undefined) ?? "(sem título)";
      const bodyPreview = ((raw.body as Record<string, unknown> | undefined)?.content as string | undefined) ?? null;
      const location = ((raw.location as Record<string, unknown> | undefined)?.displayName as string | undefined) ?? null;
      const start = raw.start as Record<string, unknown> | undefined;
      const end = raw.end as Record<string, unknown> | undefined;
      if (!lastModified || !start || !end) continue;
      const normalized: NormalizedRemoteEvent = {
        externalId: id,
        updatedIso: lastModified,
        cancelled: false,
        title: subject,
        description: bodyPreview,
        location,
        startsAt: new Date(`${start.dateTime as string}Z`),
        endsAt: new Date(`${end.dateTime as string}Z`),
        allDay: Boolean(raw.isAllDay),
        timezone: (start.timeZone as string | undefined) ?? "UTC",
      };
      const outcome = await upsertOrRemove(db, source, normalized);
      if (outcome === "upserted") eventsUpserted += 1;
    } catch (perEventErr) {
      // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring -- o primeiro argumento e um template literal JA interpolado, sem nenhum especificador de formato; o segundo argumento e separado de proposito, para o Node imprimir o erro como valor e nao concatenado na mensagem.
      console.error(`[calendar-sync] falha ao processar evento Microsoft ${raw.id as string}:`, perEventErr instanceof Error ? perEventErr.message : perEventErr);
    }
  }

  return { eventsUpserted, eventsRemoved, nextCursor: nextDeltaLink ?? source.syncCursor, status: "conectado", errorMessage: null };
}
