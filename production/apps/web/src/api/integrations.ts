import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

export type IntegrationProvider = "google" | "microsoft";

export interface IntegrationWatchDto {
  resource: string;
  watchExpiresAt: string | null;
  lastRenewedAt: string | null;
  lastRenewalError: string | null;
}

export interface IntegrationConnectionDto {
  provider: IntegrationProvider;
  status: "desconectado" | "conectando" | "conectado" | "erro";
  accountEmail: string | null;
  msTenantId: string | null;
  tokenExpiresAt: string | null;
  errorMessage: string | null;
  watches: IntegrationWatchDto[];
}

export function listIntegrations(): Promise<IntegrationConnectionDto[]> {
  return apiGet("/integrations");
}

export function connectGoogleIntegration(): Promise<{ authUrl: string }> {
  return apiPost("/integrations/google/connect");
}

export function connectMicrosoftIntegration(tenantId: string): Promise<{ authUrl: string }> {
  return apiPost("/integrations/microsoft/connect", { tenantId });
}

export function disconnectIntegration(
  provider: IntegrationProvider,
): Promise<IntegrationConnectionDto> {
  return apiDelete(`/integrations/${provider}`);
}

/** Fase 12 (doc 12): terceiro provider (IMAP/SMTP manual) — tabela própria, dois escopos (organização/pessoal), nunca devolve a senha de volta. */
export interface CustomEmailConnectionDto {
  imapHost: string;
  imapPort: number;
  imapUseTls: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUseTls: boolean;
  username: string;
  password: string;
}

export interface CustomEmailConnectionSummaryDto {
  status: "desconectado" | "conectando" | "conectado" | "erro";
  username: string | null;
  imapHost: string | null;
  imapPort: number | null;
  smtpHost: string | null;
  smtpPort: number | null;
  errorMessage: string | null;
  lastSyncedAt: string | null;
}

export function getCustomEmailOrgConnection(): Promise<CustomEmailConnectionSummaryDto> {
  return apiGet("/integrations/custom-email/organization");
}

export function saveCustomEmailOrgConnection(
  dto: CustomEmailConnectionDto,
): Promise<CustomEmailConnectionSummaryDto> {
  return apiPatch("/integrations/custom-email/organization", dto);
}

export function disconnectCustomEmailOrgConnection(): Promise<CustomEmailConnectionSummaryDto> {
  return apiDelete("/integrations/custom-email/organization");
}

export function getCustomEmailPersonalConnection(): Promise<CustomEmailConnectionSummaryDto> {
  return apiGet("/integrations/custom-email/me");
}

export function saveCustomEmailPersonalConnection(
  dto: CustomEmailConnectionDto,
): Promise<CustomEmailConnectionSummaryDto> {
  return apiPatch("/integrations/custom-email/me", dto);
}

export function disconnectCustomEmailPersonalConnection(): Promise<CustomEmailConnectionSummaryDto> {
  return apiDelete("/integrations/custom-email/me");
}
