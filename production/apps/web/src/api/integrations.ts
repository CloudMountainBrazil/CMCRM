import { apiDelete, apiGet, apiPost } from "./client.js";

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

export function disconnectIntegration(provider: IntegrationProvider): Promise<IntegrationConnectionDto> {
  return apiDelete(`/integrations/${provider}`);
}
