import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from "./client.js";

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
  /** `false` = o aplicativo do fornecedor não foi cadastrado na instalação. */
  appConfigured?: boolean;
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

/**
 * Fase 3 (doc 14 §2, escopo 2/3/4 — decisões D04/D10/D21) — catálogo extensível de integrações.
 *
 * `unlocked` é a base dos gates de navegação: configurar o WhatsApp libera o item de menu
 * "Mensagens" (que existia com gate desde a Fase 11.4 e era inalcançável porque nenhuma UI
 * chamava o endpoint de configuração), e habilitar o Pre-Sales libera Propostas (Produtos saiu do
 * gate na F4 do doc 16, D37).
 */
export type IntegrationTab = "email" | "calendario" | "outras";

export interface IntegrationFieldDto {
  key: string;
  label: string;
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
  type?: "sim_nao" | "escolha";
  options?: { value: string; label: string }[];
}

export interface IntegrationStatusDto {
  key: string;
  name: string;
  tab: IntegrationTab;
  description: string;
  storage: "connection_table" | "organization_columns" | "generic";
  configured: boolean;
  enabled: boolean;
  values: Record<string, unknown>;
  fields?: IntegrationFieldDto[];
  unlocks?: "messages" | "proposals" | null;
  unavailableReason?: string | null;
  configuredAt: string | null;
  /** CMCRM-035 (QA F2, 08/11/2026): o par TÉCNICO com o PreSales — null fora da entrada `presales`. */
  technicalPair: { integrated: boolean; motivo: string | null; verifiedAt: string | null } | null;
}

export interface IntegrationCatalogDto {
  integrations: IntegrationStatusDto[];
  unlocked: { messages: boolean; proposals: boolean };
}

export function getIntegrationCatalog(): Promise<IntegrationCatalogDto> {
  return apiGet("/integrations/catalog");
}

/** Só integrações de armazenamento genérico (hoje o gate do Pre-Sales). Exige admin. */
export function configureIntegration(
  key: string,
  enabled: boolean,
  values: Record<string, unknown> = {},
): Promise<IntegrationCatalogDto> {
  return apiPut(`/integrations/catalog/${encodeURIComponent(key)}`, { enabled, values });
}
