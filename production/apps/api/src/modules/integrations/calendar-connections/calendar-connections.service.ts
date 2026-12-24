import { redactText } from "integrations-security";
import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { decodeJwt } from "jose";
import type { Kysely, Transaction } from "kysely";
import { withScheduler, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../../db/db.module.js";
import { CALENDAR_SCOPES } from "../google/scopes.js";
import {
  buildGoogleAuthUrl,
  createGoogleOAuth2Client,
  exchangeGoogleCodeForTokens,
  googleOAuthConfigurado,
  loadGoogleOAuthEnvConfig,
} from "../google/oauth-client.js";
import { encryptSecret } from "integrations-security";

export interface CalendarConnectionSummary {
  status: string;
  accountEmail: string | null;
  errorMessage: string | null;
  lastSyncedAt: string | null;
  /** Só nas leituras da tela: o aplicativo Google está cadastrado nesta instalação. */
  appConfigured?: boolean;
}

const EMPTY_SUMMARY: CalendarConnectionSummary = {
  status: "desconectado",
  accountEmail: null,
  errorMessage: null,
  lastSyncedAt: null,
};

/**
 * Dono de `integration_calendar_connections` (doc 12 Fase 11.1) — terceiro provider de
 * calendário, "Google Calendar" standalone (empresa sem Google Workspace nem Microsoft 365),
 * decisão do proprietário do produto (doc 12 §1.3 item 13): coexiste nos DOIS níveis, mesmo
 * padrão dual já usado para o e-mail IMAP/SMTP (`CustomEmailIntegrationService`, Fase 12).
 * OAuth real (mesmo client/scopes de `IntegrationsService`, provider `google`), mas escopado só
 * a `calendar.events` (`CALENDAR_SCOPES`, não `ALL_GOOGLE_SCOPES`) — usuário não precisa ter
 * Gmail/Workspace para conectar só o calendário. Reaproveita a MESMA rota de callback OAuth do
 * Google (`GOOGLE_OAUTH_REDIRECT_URI` já configurado, único redirect URI a cadastrar no Google
 * Cloud Console) — o callback resolve por `oauth_state` em QUAL tabela a linha pendente está
 * (`integration_connections` ou `integration_calendar_connections`), não por uma rota distinta.
 */
@Injectable()
export class CalendarConnectionsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /**
   * Mesmo achado/fix de `integrations.service.ts::webOrigin` (09/08/2026): `WEB_ORIGIN` aceita
   * lista separada por vírgula (`main.ts`, CORS), mas esta função devolvia a string inteira
   * sem separar — quebraria `new URL()` assim que o redirect fosse exercitado de verdade.
   */
  private webOrigin(): string {
    const origins = (process.env.WEB_ORIGIN ?? "http://localhost:5173")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    return (
      origins.find((o) => !o.includes("localhost") && !o.includes("127.0.0.1")) ??
      origins[0] ??
      "http://localhost:5173"
    );
  }

  private buildRedirectUrl(
    destination: "org" | "personal",
    status: "conectado" | "erro",
    message?: string,
  ): string {
    const path = destination === "personal" ? "/app/my-account" : "/app/admin/integrations";
    const url = new URL(`${this.webOrigin()}${path}`);
    url.searchParams.set("provider", "google_calendar");
    url.searchParams.set("status", status);
    if (message) url.searchParams.set("message", message);
    return url.toString();
  }

  private async resolveViewerId(trx: Transaction<Database>, email: string): Promise<string> {
    const user = await trx
      .selectFrom("users")
      .select("id")
      .where("email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return user.id;
  }

  private toSummary(
    row:
      | {
          status: string;
          account_email: string | null;
          error_message: string | null;
          last_synced_at: Date | null;
        }
      | undefined,
  ): CalendarConnectionSummary {
    if (!row) return EMPTY_SUMMARY;
    return {
      status: row.status,
      accountEmail: row.account_email,
      errorMessage: row.error_message,
      lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
    };
  }

  private async select(
    trx: Transaction<Database>,
    userIdFilter: "is null" | { eq: string },
  ): Promise<CalendarConnectionSummary> {
    let query = trx
      .selectFrom("integration_calendar_connections")
      .select(["status", "account_email", "error_message", "last_synced_at"]);
    query =
      userIdFilter === "is null"
        ? query.where("user_id", "is", null)
        : query.where("user_id", "=", userIdFilter.eq);
    return this.toSummary(await query.executeTakeFirst());
  }

  async getOrgConnection(tenantContext: TenantContext): Promise<CalendarConnectionSummary> {
    const conexao = await withTenant(this.db, tenantContext, (trx) => this.select(trx, "is null"));
    return { ...conexao, appConfigured: googleOAuthConfigurado() };
  }

  async getPersonalConnection(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<CalendarConnectionSummary> {
    const conexao = await withTenant(this.db, tenantContext, async (trx) =>
      this.select(trx, { eq: await this.resolveViewerId(trx, viewerEmail) }),
    );
    return { ...conexao, appConfigured: googleOAuthConfigurado() };
  }

  private async upsertConnectingRow(
    trx: Transaction<Database>,
    tenantContext: TenantContext,
    connectedByUserId: string,
    userId: string | null,
    state: string,
  ): Promise<void> {
    const existing = await (userId === null
      ? trx
          .selectFrom("integration_calendar_connections")
          .select("id")
          .where("user_id", "is", null)
          .executeTakeFirst()
      : trx
          .selectFrom("integration_calendar_connections")
          .select("id")
          .where("user_id", "=", userId)
          .executeTakeFirst());
    if (existing) {
      await trx
        .updateTable("integration_calendar_connections")
        .set({
          status: "conectando",
          oauth_state: state,
          connected_by_user_id: connectedByUserId,
          error_message: null,
        })
        .where("id", "=", existing.id)
        .execute();
      return;
    }
    await trx
      .insertInto("integration_calendar_connections")
      .values({
        id: randomUUID(),
        organization_id: tenantContext.organizationId,
        user_id: userId,
        status: "conectando",
        oauth_state: state,
        connected_by_user_id: connectedByUserId,
      })
      .execute();
  }

  async connectOrg(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<{ authUrl: string }> {
    let config;
    try {
      config = loadGoogleOAuthEnvConfig();
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Google não configurado.");
    }
    const state = randomUUID();
    await withTenant(this.db, tenantContext, async (trx) =>
      this.upsertConnectingRow(
        trx,
        tenantContext,
        await this.resolveViewerId(trx, viewerEmail),
        null,
        state,
      ),
    );
    const client = createGoogleOAuth2Client(config);
    return { authUrl: buildGoogleAuthUrl(client, { state, scope: CALENDAR_SCOPES }) };
  }

  async connectPersonal(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<{ authUrl: string }> {
    let config;
    try {
      config = loadGoogleOAuthEnvConfig();
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Google não configurado.");
    }
    const state = randomUUID();
    await withTenant(this.db, tenantContext, async (trx) => {
      const viewerId = await this.resolveViewerId(trx, viewerEmail);
      return this.upsertConnectingRow(trx, tenantContext, viewerId, viewerId, state);
    });
    const client = createGoogleOAuth2Client(config);
    return { authUrl: buildGoogleAuthUrl(client, { state, scope: CALENDAR_SCOPES }) };
  }

  /** Rota pública (callback OAuth). `null` de retorno significa "este `state` não é de uma conexão de calendário standalone" — quem chama tenta o fluxo Google Workspace/Microsoft 365 em seguida. */
  async tryHandleCallback(
    code: string | undefined,
    state: string | undefined,
  ): Promise<string | null> {
    if (!state) return null;
    const resolved = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("integration_calendar_connections")
        .select(["id", "organization_id", "user_id"])
        .where("oauth_state", "=", state)
        .executeTakeFirst(),
    );
    if (!resolved) return null;
    const destination = resolved.user_id ? "personal" : "org";

    if (!code) {
      await withTenant(this.db, { organizationId: resolved.organization_id }, (trx) =>
        trx
          .updateTable("integration_calendar_connections")
          .set({
            status: "erro",
            error_message: "Consentimento negado ou cancelado pelo usuário.",
            oauth_state: null,
          })
          .where("id", "=", resolved.id)
          .execute(),
      );
      return this.buildRedirectUrl(destination, "erro", "Consentimento negado ou cancelado.");
    }

    try {
      const config = loadGoogleOAuthEnvConfig();
      const client = createGoogleOAuth2Client(config);
      const tokens = await exchangeGoogleCodeForTokens(client, code);
      if (!tokens.access_token || !tokens.refresh_token)
        throw new Error(
          "Google não devolveu refresh_token (esperado com access_type=offline + prompt=consent).",
        );
      const email = tokens.id_token
        ? (decodeJwt(tokens.id_token).email as string | undefined)
        : undefined;
      if (!email) throw new Error("Google não devolveu id_token com e-mail da conta.");

      await withTenant(this.db, { organizationId: resolved.organization_id }, (trx) =>
        trx
          .updateTable("integration_calendar_connections")
          .set({
            status: "conectado",
            account_email: email,
            access_token_encrypted: encryptSecret(tokens.access_token!),
            refresh_token_encrypted: encryptSecret(tokens.refresh_token!),
            token_expires_at: tokens.expiry_date
              ? new Date(tokens.expiry_date).toISOString()
              : null,
            oauth_state: null,
            error_message: null,
          })
          .where("id", "=", resolved.id)
          .execute(),
      );
      return this.buildRedirectUrl(destination, "conectado");
    } catch (err) {
      const message = redactText(
        err instanceof Error ? err.message : "Falha ao conectar Google Calendar.",
      );
      await withTenant(this.db, { organizationId: resolved.organization_id }, (trx) =>
        trx
          .updateTable("integration_calendar_connections")
          .set({ status: "erro", error_message: message, oauth_state: null })
          .where("id", "=", resolved.id)
          .execute(),
      );
      return this.buildRedirectUrl(destination, "erro", message);
    }
  }

  async disconnectOrg(tenantContext: TenantContext): Promise<CalendarConnectionSummary> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const deleted = await trx
        .deleteFrom("integration_calendar_connections")
        .where("user_id", "is", null)
        .executeTakeFirst();
      if (Number(deleted.numDeletedRows) === 0)
        throw new NotFoundException("conexão da organização não configurada");
      return EMPTY_SUMMARY;
    });
  }

  async disconnectPersonal(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<CalendarConnectionSummary> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const userId = await this.resolveViewerId(trx, viewerEmail);
      const deleted = await trx
        .deleteFrom("integration_calendar_connections")
        .where("user_id", "=", userId)
        .executeTakeFirst();
      if (Number(deleted.numDeletedRows) === 0)
        throw new NotFoundException("conexão pessoal não configurada");
      return EMPTY_SUMMARY;
    });
  }
}
