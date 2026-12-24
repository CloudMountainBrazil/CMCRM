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
import { KYSELY_DB } from "../../db/db.module.js";
import type { ConnectMicrosoftDto } from "./dto/connect-microsoft.dto.js";
import { IntegrationsTemporalClientService } from "./integrations-temporal-client.service.js";
import {
  buildGoogleAuthUrl,
  createGoogleOAuth2Client,
  exchangeGoogleCodeForTokens,
  googleOAuthConfigurado,
  loadGoogleOAuthEnvConfig,
} from "./google/oauth-client.js";
import {
  buildMicrosoftAuthUrl,
  createMicrosoftConfidentialClient,
  exchangeMicrosoftCodeForTokens,
  extractRefreshTokenFromCache,
  loadMicrosoftOAuthEnvConfig,
  microsoftOAuthConfigurado,
} from "./microsoft/oauth-client.js";
import { encryptSecret } from "integrations-security";

export type IntegrationProvider = "google" | "microsoft";

const WATCH_RESOURCES_BY_PROVIDER: Record<IntegrationProvider, readonly string[]> = {
  // Sem recurso de correio enquanto a integração estiver em revisão (22/12/2026).
  google: ["google_calendar"],
  microsoft: ["graph_calendar"],
};

interface WatchSummary {
  resource: string;
  watchExpiresAt: string | null;
  lastRenewedAt: string | null;
  lastRenewalError: string | null;
}

interface ConnectionSummary {
  provider: IntegrationProvider;
  status: string;
  accountEmail: string | null;
  msTenantId: string | null;
  tokenExpiresAt: string | null;
  errorMessage: string | null;
  watches: WatchSummary[];
}

/**
 * Dono de `integration_connections`/`integration_watches` (doc 10 §2 item 3, Fase 7).
 * OAuth real (Google/Microsoft) sem credencial provisionada em nenhum lugar do ecossistema
 * (reconfirmado nesta fase) — toda chamada real (troca de código, watch/subscription) que
 * depender da credencial falha com erro real e visível (doc 00 §5 regra 7), nunca finge
 * sucesso. O callback OAuth é uma rota PÚBLICA (o browser é redirecionado pelo provedor sem
 * levar nosso Bearer token) — a correlação real com a organização que iniciou o fluxo é o
 * `oauth_state` opaco de uso único, resolvido via `withScheduler()` (mesmo mecanismo real já
 * usado pelo webhook do WhatsApp para resolver tenant antes de existir sessão, Fase 3/5).
 */
@Injectable()
export class IntegrationsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(IntegrationsTemporalClientService)
    private readonly temporalClient: IntegrationsTemporalClientService,
  ) {}

  /**
   * Achado real (09/08/2026, ao provisionar credencial OAuth de verdade pela primeira vez):
   * `WEB_ORIGIN` aceita lista separada por vírgula (`main.ts`, CORS) mas esta função devolvia
   * a string inteira sem separar — `new URL(webOrigin() + path)` quebraria (vírgula não é
   * caractere válido de host/porta) assim que este redirect fosse exercitado de verdade.
   * Corrigido: separa e prefere a primeira origem NÃO-localhost (a acessível de fora do
   * próprio host de dev, mesmo motivo por trás de `WEB_ORIGIN` ter mais de um valor).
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

  buildCallbackRedirectUrl(
    provider: IntegrationProvider,
    status: "conectado" | "erro",
    message?: string,
  ): string {
    const url = new URL(`${this.webOrigin()}/app/admin/integrations`);
    url.searchParams.set("provider", provider);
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

  private async selectSummary(
    trx: Transaction<Database>,
    provider: IntegrationProvider,
  ): Promise<ConnectionSummary> {
    const connection = await trx
      .selectFrom("integration_connections")
      .select([
        "id",
        "status",
        "account_email as accountEmail",
        "ms_tenant_id as msTenantId",
        "token_expires_at as tokenExpiresAt",
        "error_message as errorMessage",
      ])
      .where("provider", "=", provider)
      .executeTakeFirst();

    if (!connection) {
      return {
        provider,
        status: "desconectado",
        accountEmail: null,
        msTenantId: null,
        tokenExpiresAt: null,
        errorMessage: null,
        watches: [],
      };
    }

    const watches = await trx
      .selectFrom("integration_watches")
      .select([
        "resource",
        "watch_expires_at as watchExpiresAt",
        "last_renewed_at as lastRenewedAt",
        "last_renewal_error as lastRenewalError",
      ])
      .where("connection_id", "=", connection.id)
      // Watch de correio antigo não aparece: a leitura está desligada.
      .where("resource", "in", [...WATCH_RESOURCES_BY_PROVIDER[provider]])
      .execute();

    return {
      provider,
      status: connection.status,
      accountEmail: connection.accountEmail,
      msTenantId: connection.msTenantId,
      tokenExpiresAt: connection.tokenExpiresAt
        ? new Date(connection.tokenExpiresAt).toISOString()
        : null,
      errorMessage: connection.errorMessage,
      watches: watches.map((w) => ({
        resource: w.resource,
        watchExpiresAt: w.watchExpiresAt ? new Date(w.watchExpiresAt).toISOString() : null,
        lastRenewedAt: w.lastRenewedAt ? new Date(w.lastRenewedAt).toISOString() : null,
        lastRenewalError: w.lastRenewalError,
      })),
    };
  }

  async list(
    tenantContext: TenantContext,
  ): Promise<Array<ConnectionSummary & { appConfigured: boolean }>> {
    return withTenant(this.db, tenantContext, async (trx) => [
      {
        ...(await this.selectSummary(trx, "google")),
        appConfigured: googleOAuthConfigurado(),
      },
      {
        ...(await this.selectSummary(trx, "microsoft")),
        appConfigured: microsoftOAuthConfigurado(),
      },
    ]);
  }

  private async upsertConnectingRow(
    trx: Transaction<Database>,
    tenantContext: TenantContext,
    viewerEmail: string,
    provider: IntegrationProvider,
    state: string,
    msTenantId?: string,
  ): Promise<string> {
    const viewerId = await this.resolveViewerId(trx, viewerEmail);
    const existing = await trx
      .selectFrom("integration_connections")
      .select("id")
      .where("provider", "=", provider)
      .executeTakeFirst();
    if (existing) {
      await trx
        .updateTable("integration_connections")
        .set({
          status: "conectando",
          oauth_state: state,
          connected_by_user_id: viewerId,
          error_message: null,
          ms_tenant_id: msTenantId ?? undefined,
        })
        .where("id", "=", existing.id)
        .execute();
      return existing.id;
    }
    const id = randomUUID();
    await trx
      .insertInto("integration_connections")
      .values({
        id,
        organization_id: tenantContext.organizationId,
        provider,
        status: "conectando",
        oauth_state: state,
        connected_by_user_id: viewerId,
        ms_tenant_id: msTenantId ?? null,
      })
      .execute();
    return id;
  }

  async connectGoogle(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<{ authUrl: string }> {
    let config;
    try {
      config = loadGoogleOAuthEnvConfig();
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Google Workspace não configurado.",
      );
    }
    const state = randomUUID();
    await withTenant(this.db, tenantContext, (trx) =>
      this.upsertConnectingRow(trx, tenantContext, viewerEmail, "google", state),
    );
    const client = createGoogleOAuth2Client(config);
    return { authUrl: buildGoogleAuthUrl(client, { state }) };
  }

  async connectMicrosoft(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: ConnectMicrosoftDto,
  ): Promise<{ authUrl: string }> {
    let config;
    try {
      config = loadMicrosoftOAuthEnvConfig();
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Microsoft 365 não configurado.",
      );
    }
    const state = randomUUID();
    await withTenant(this.db, tenantContext, (trx) =>
      this.upsertConnectingRow(trx, tenantContext, viewerEmail, "microsoft", state, dto.tenantId),
    );
    const client = createMicrosoftConfidentialClient(config, dto.tenantId);
    const authUrl = await buildMicrosoftAuthUrl(client, { state, redirectUri: config.redirectUri });
    return { authUrl };
  }

  private async ensureWatchRows(
    trx: Transaction<Database>,
    organizationId: string,
    connectionId: string,
    provider: IntegrationProvider,
  ): Promise<void> {
    for (const resource of WATCH_RESOURCES_BY_PROVIDER[provider]) {
      const existing = await trx
        .selectFrom("integration_watches")
        .select("id")
        .where("connection_id", "=", connectionId)
        .where("resource", "=", resource)
        .executeTakeFirst();
      if (!existing) {
        // `watch_expires_at` já "vencido" (agora) — a primeira execução do workflow de
        // renovação (disparado logo após o connect) tenta registrar o watch/subscription
        // real imediatamente, em vez de esperar um ciclo inteiro de renovação.
        await trx
          .insertInto("integration_watches")
          .values({
            id: randomUUID(),
            organization_id: organizationId,
            connection_id: connectionId,
            resource,
            watch_expires_at: new Date().toISOString(),
          })
          .execute();
      }
    }
  }

  /**
   * Rota pública (sem `JwtAuthGuard` possível — o Google redireciona o browser diretamente
   * para cá). `code`/`state` genuínos só existem depois de um consentimento real (ADR 0008
   * §4.1) — sem credencial real provisionada, `exchangeGoogleCodeForTokens` nunca chega a ser
   * chamado com um `code` de verdade neste ambiente; o caminho de erro abaixo é o que roda de
   * fato hoje (`GOOGLE_OAUTH_CLIENT_ID` ausente).
   */
  async handleGoogleCallback(code: string | undefined, state: string | undefined): Promise<string> {
    if (!state)
      return this.buildCallbackRedirectUrl(
        "google",
        "erro",
        "state ausente no callback do Google.",
      );
    const resolved = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("integration_connections")
        .select(["id", "organization_id"])
        .where("provider", "=", "google")
        .where("oauth_state", "=", state)
        .executeTakeFirst(),
    );
    if (!resolved)
      return this.buildCallbackRedirectUrl(
        "google",
        "erro",
        "state inválido, expirado ou já consumido.",
      );

    if (!code) {
      await withTenant(this.db, { organizationId: resolved.organization_id }, (trx) =>
        trx
          .updateTable("integration_connections")
          .set({
            status: "erro",
            error_message: "Consentimento negado ou cancelado pelo usuário.",
            oauth_state: null,
          })
          .where("id", "=", resolved.id)
          .execute(),
      );
      return this.buildCallbackRedirectUrl("google", "erro", "Consentimento negado ou cancelado.");
    }

    try {
      const config = loadGoogleOAuthEnvConfig();
      const client = createGoogleOAuth2Client(config);
      const tokens = await exchangeGoogleCodeForTokens(client, code);
      if (!tokens.access_token || !tokens.refresh_token) {
        throw new Error(
          "Google não devolveu refresh_token (esperado com access_type=offline + prompt=consent).",
        );
      }
      // `id_token` é a resposta direta e autenticada (client secret) do endpoint de token do
      // Google via HTTPS server-to-server — decodificado sem reverificar assinatura (o canal
      // já é o ponto de confiança, mesmo raciocínio de qualquer troca de código OAuth
      // server-side), só para extrair o e-mail da conta conectada.
      const email = tokens.id_token
        ? (decodeJwt(tokens.id_token).email as string | undefined)
        : undefined;
      if (!email) throw new Error("Google não devolveu id_token com e-mail da conta.");

      await withTenant(this.db, { organizationId: resolved.organization_id }, async (trx) => {
        await trx
          .updateTable("integration_connections")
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
          .execute();
        await this.ensureWatchRows(trx, resolved.organization_id, resolved.id, "google");
      });

      await this.temporalClient.startGoogleWatchRenewalWorkflow({
        organizationId: resolved.organization_id,
        connectionId: resolved.id,
        gmailExpiresAtMs: Date.now(),
        calendarExpiresAtMs: Date.now(),
      });
      return this.buildCallbackRedirectUrl("google", "conectado");
    } catch (err) {
      const message = redactText(
        err instanceof Error ? err.message : "Falha ao conectar Google Workspace.",
      );
      await withTenant(this.db, { organizationId: resolved.organization_id }, (trx) =>
        trx
          .updateTable("integration_connections")
          .set({ status: "erro", error_message: message, oauth_state: null })
          .where("id", "=", resolved.id)
          .execute(),
      );
      return this.buildCallbackRedirectUrl("google", "erro", message);
    }
  }

  async handleMicrosoftCallback(
    code: string | undefined,
    state: string | undefined,
  ): Promise<string> {
    if (!state)
      return this.buildCallbackRedirectUrl(
        "microsoft",
        "erro",
        "state ausente no callback da Microsoft.",
      );
    const resolved = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("integration_connections")
        .select(["id", "organization_id", "ms_tenant_id as msTenantId"])
        .where("provider", "=", "microsoft")
        .where("oauth_state", "=", state)
        .executeTakeFirst(),
    );
    if (!resolved)
      return this.buildCallbackRedirectUrl(
        "microsoft",
        "erro",
        "state inválido, expirado ou já consumido.",
      );

    if (!code || !resolved.msTenantId) {
      await withTenant(this.db, { organizationId: resolved.organization_id }, (trx) =>
        trx
          .updateTable("integration_connections")
          .set({
            status: "erro",
            error_message: "Consentimento negado ou cancelado pelo usuário.",
            oauth_state: null,
          })
          .where("id", "=", resolved.id)
          .execute(),
      );
      return this.buildCallbackRedirectUrl(
        "microsoft",
        "erro",
        "Consentimento negado ou cancelado.",
      );
    }

    try {
      const config = loadMicrosoftOAuthEnvConfig();
      const client = createMicrosoftConfidentialClient(config, resolved.msTenantId);
      const result = await exchangeMicrosoftCodeForTokens(client, code, config.redirectUri);
      if (!result?.accessToken || !result.account?.username) {
        throw new Error("Microsoft não devolveu access token/conta válidos.");
      }
      const refreshToken = extractRefreshTokenFromCache(client);

      await withTenant(this.db, { organizationId: resolved.organization_id }, async (trx) => {
        await trx
          .updateTable("integration_connections")
          .set({
            status: "conectado",
            account_email: result.account!.username,
            access_token_encrypted: encryptSecret(result.accessToken),
            refresh_token_encrypted: encryptSecret(refreshToken),
            token_expires_at: result.expiresOn ? result.expiresOn.toISOString() : null,
            oauth_state: null,
            error_message: null,
          })
          .where("id", "=", resolved.id)
          .execute();
        await this.ensureWatchRows(trx, resolved.organization_id, resolved.id, "microsoft");
      });

      await this.temporalClient.startMicrosoftSubscriptionRenewalWorkflow({
        organizationId: resolved.organization_id,
        connectionId: resolved.id,
        mailExpiresAtMs: Date.now(),
        calendarExpiresAtMs: Date.now(),
      });
      return this.buildCallbackRedirectUrl("microsoft", "conectado");
    } catch (err) {
      const message = redactText(
        err instanceof Error ? err.message : "Falha ao conectar Microsoft 365.",
      );
      await withTenant(this.db, { organizationId: resolved.organization_id }, (trx) =>
        trx
          .updateTable("integration_connections")
          .set({ status: "erro", error_message: message, oauth_state: null })
          .where("id", "=", resolved.id)
          .execute(),
      );
      return this.buildCallbackRedirectUrl("microsoft", "erro", message);
    }
  }

  async disconnect(
    tenantContext: TenantContext,
    provider: IntegrationProvider,
  ): Promise<ConnectionSummary> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("integration_connections")
        .select("id")
        .where("provider", "=", provider)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("integração não conectada");
      await trx
        .deleteFrom("integration_watches")
        .where("connection_id", "=", existing.id)
        .execute();
      await trx
        .updateTable("integration_connections")
        .set({
          status: "desconectado",
          account_email: null,
          access_token_encrypted: null,
          refresh_token_encrypted: null,
          token_expires_at: null,
          error_message: null,
          oauth_state: null,
        })
        .where("id", "=", existing.id)
        .execute();
      return this.selectSummary(trx, provider);
    });
  }
}
