import { apiGet, apiPatch, apiPublicGet, apiPublicPost } from "./client.js";

export interface OrganizationDto {
  id: string;
  name: string;
  slug: string;
  legal_name: string | null;
  tax_id: string | null;
  country: string;
  timezone: string;
  currency: string;
  /** Fase 9 (doc 10 §3): limite real de desconto sem escalonamento — vem como string do backend (tipo `numeric` do Postgres), converta antes de formatar/comparar. */
  discountApprovalThresholdPercent: string;
  /** Fase 5 (doc 10 §3): wiring real BYO do WhatsApp Cloud API — presença (não null/vazio) é o sinal real já existente de "organização configurou WhatsApp", reaproveitado pela Fase 11.4 Parte C para o gate do item de nav "Mensagens" (o backend já retornava este campo em `GET /organizations/me`, só não estava tipado no frontend). */
  whatsappPhoneNumberId: string | null;
  whatsappBusinessAccountId: string | null;
  /** Fase 12 ampliada (11/08/2026): modelo HTML de assinatura de e-mail padrão (migration 0034) — placeholders `{{nome}}`/`{{cargo}}`/`{{telefone}}`/`{{email}}`/`{{empresa}}` substituídos no frontend ao montar o compose. Já sanitizado pelo servidor. */
  emailSignatureTemplate: string | null;
  created_at: string;
}

export interface BootstrapOrganizationPayload {
  admin: { nomeCompleto: string; email: string; senha: string };
  organization: {
    nomeExibicao: string;
    razaoSocial: string;
    cnpj: string;
    pais: string;
    fusoHorario: string;
    moeda: string;
  };
  teams: { nome: string }[];
}

export function getBootstrapStatus(): Promise<{ hasAnyOrganization: boolean }> {
  return apiPublicGet("/organizations/bootstrap-status");
}

export function bootstrapOrganization(
  payload: BootstrapOrganizationPayload,
): Promise<{ organizationId: string; slug: string }> {
  return apiPublicPost("/organizations/bootstrap", payload);
}

export function getMyOrganization(): Promise<OrganizationDto> {
  return apiGet("/organizations/me");
}

/** Fase 9 (doc 10 §3): só o Administrador da Organização edita (`OrgAdminGuard` no backend). */
export function updateApprovalSettings(payload: {
  discountApprovalThresholdPercent: number;
}): Promise<{ id: string; discountApprovalThresholdPercent: string }> {
  return apiPatch("/organizations/me/approval-settings", payload);
}

/** Fase 12 ampliada (11/08/2026): modelo de assinatura de e-mail padrão — só `org_admin` (`OrgAdminGuard` no backend). */
export function updateEmailSignatureTemplate(payload: {
  emailSignatureTemplate: string;
}): Promise<{ id: string; emailSignatureTemplate: string | null }> {
  return apiPatch("/organizations/me/email-signature-template", payload);
}
