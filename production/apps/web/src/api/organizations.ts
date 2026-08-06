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
  created_at: string;
}

export interface BootstrapOrganizationPayload {
  admin: { nomeCompleto: string; email: string; senha: string };
  organization: { nomeExibicao: string; razaoSocial: string; cnpj: string; pais: string; fusoHorario: string; moeda: string };
  teams: { nome: string }[];
}

export function getBootstrapStatus(): Promise<{ hasAnyOrganization: boolean }> {
  return apiPublicGet("/organizations/bootstrap-status");
}

export function bootstrapOrganization(payload: BootstrapOrganizationPayload): Promise<{ organizationId: string; slug: string }> {
  return apiPublicPost("/organizations/bootstrap", payload);
}

export function getMyOrganization(): Promise<OrganizationDto> {
  return apiGet("/organizations/me");
}

/** Fase 9 (doc 10 §3): só o Administrador da Organização edita (`OrgAdminGuard` no backend). */
export function updateApprovalSettings(payload: { discountApprovalThresholdPercent: number }): Promise<{ id: string; discountApprovalThresholdPercent: string }> {
  return apiPatch("/organizations/me/approval-settings", payload);
}
