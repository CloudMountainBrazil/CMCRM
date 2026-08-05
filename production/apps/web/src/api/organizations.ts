import { apiGet, apiPublicGet, apiPublicPost } from "./client.js";

export interface OrganizationDto {
  id: string;
  name: string;
  slug: string;
  legal_name: string | null;
  tax_id: string | null;
  country: string;
  timezone: string;
  currency: string;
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
