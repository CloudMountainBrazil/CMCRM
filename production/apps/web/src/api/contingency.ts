import { apiGet, apiPost } from "./client.js";

export interface PendingGrantDto {
  id: string;
  localUserId: string;
  grantedByUserId: string;
  /** `false` para quem pediu a liberação e para o alvo dela. */
  viewerCanApprove?: boolean;
  expiresAt: string;
}

export interface GrantStatusDto {
  open: boolean;
  pending: PendingGrantDto[];
}

export interface GrantResultDto {
  grant_code?: string;
  status?: "awaiting_approval";
  expires_at: string;
}

export function getGrantStatus(): Promise<GrantStatusDto> {
  return apiGet("/auth/cmiam/contingency/grants");
}

export function createGrant(input: {
  local_user_id: string;
  grant_type: "mfa_waiver" | "no_credential";
  reason: string;
}): Promise<GrantResultDto> {
  return apiPost("/auth/cmiam/contingency/grants", input);
}

export function approveGrant(id: string): Promise<GrantResultDto> {
  return apiPost(`/auth/cmiam/contingency/grants/${id}/approve`, {});
}
