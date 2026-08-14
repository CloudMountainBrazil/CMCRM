import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

export interface UserDto {
  id: string;
  name: string;
  email: string;
  role: "org_admin" | "member";
  /** Fase 1 do doc 14: ciclo de vida real — `inativo` é reversível, `removido` é terminal. */
  status: "ativo" | "convite-pendente" | "inativo" | "removido";
  teamId: string | null;
  teamName: string | null;
  deactivatedAt: string | null;
  deactivationReason: string | null;
  removedAt: string | null;
  permissionProfileId: string | null;
  permissionProfileSlug: string | null;
  permissionProfileName: string | null;
  permissionProfileCapabilities: string[] | null;
  /** Fase 9 do doc 14 (D32) — quem é responsável por gerenciar esta instalação. No máximo um por organização. */
  isMasterEmail: boolean;
}

export interface TeamDto {
  id: string;
  name: string;
  description: string | null;
  managerUserId: string | null;
  managerName: string | null;
  memberCount: number;
  isActive: boolean;
}

/** Capacidade do catálogo — só entra aqui o que algum guard do backend aplica de verdade. */
export interface CapabilityDto {
  key: string;
  label: string;
  category: string;
  description: string;
}

export interface PermissionProfileDto {
  id: string;
  slug: string;
  name: string;
  jobRole: string | null;
  capabilities: string[];
  isSystem: boolean;
  userCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface InviteUserPayload {
  name: string;
  email: string;
  permissionProfileSlug: string;
  teamId?: string;
}

export function listUsers(options: { includeInactive?: boolean } = {}): Promise<UserDto[]> {
  return apiGet(`/users${options.includeInactive ? "?includeInactive=true" : ""}`);
}

/** Fase 12 ampliada (11/08/2026): auto-atualização do PRÓPRIO perfil (telefone/cargo, usados na assinatura de e-mail) — qualquer usuário autenticado, sem exigir `org_admin`. */
export function updateMyProfile(payload: {
  phone?: string;
  jobTitle?: string;
}): Promise<{ id: string; phone: string | null; jobTitle: string | null }> {
  return apiPatch("/users/me", payload);
}

/** `temporaryPassword`: senha temporária real (uso único) — só existe nesta resposta, nunca persistida em claro. */
export function inviteUser(
  payload: InviteUserPayload,
): Promise<{ id: string; temporaryPassword: string }> {
  return apiPost("/users/invite", payload);
}

export function updateUserAssignment(
  userId: string,
  payload: { permissionProfileId?: string; teamId?: string | null },
): Promise<unknown> {
  return apiPatch(`/users/${userId}/assignment`, payload);
}

/** Fase 9 do doc 14 (D32): alvo precisa já ser org_admin ativo — 400 legível caso contrário. */
export function setMasterEmail(userId: string): Promise<{ id: string; isMasterEmail: boolean }> {
  return apiPost(`/users/${userId}/master`, {});
}

export interface DeactivateUserResult {
  id: string;
  status: string;
  keycloakSessionRevoked: boolean;
  reassigned: Record<string, number> | null;
}

export function deactivateUser(
  userId: string,
  payload: { reassignToUserId?: string; reason?: string },
): Promise<DeactivateUserResult> {
  return apiPost(`/users/${userId}/deactivate`, payload);
}

export function reactivateUser(userId: string): Promise<{ id: string; status: string }> {
  return apiPost(`/users/${userId}/reactivate`, {});
}

export function removeUser(
  userId: string,
  payload: { reassignToUserId?: string },
): Promise<DeactivateUserResult & { keycloakAccountDeleted: boolean }> {
  return apiPost(`/users/${userId}/remove`, payload);
}

export function listTeams(): Promise<TeamDto[]> {
  return apiGet("/teams");
}

export function createTeam(payload: {
  name: string;
  description?: string;
  managerUserId?: string;
}): Promise<unknown> {
  return apiPost("/teams", payload);
}

export function updateTeam(
  teamId: string,
  payload: { name?: string; description?: string | null; managerUserId?: string | null },
): Promise<TeamDto> {
  return apiPatch(`/teams/${teamId}`, payload);
}

export function setTeamActive(teamId: string, isActive: boolean): Promise<TeamDto> {
  return apiPatch(`/teams/${teamId}/active`, { isActive });
}

export function deleteTeam(teamId: string): Promise<{ id: string; deleted: boolean }> {
  return apiDelete(`/teams/${teamId}`);
}

export function listPermissionProfiles(): Promise<PermissionProfileDto[]> {
  return apiGet("/permission-profiles");
}

export function listCapabilities(): Promise<CapabilityDto[]> {
  return apiGet("/permission-profiles/capabilities");
}

export function createPermissionProfile(payload: {
  name: string;
  jobRole?: string;
  capabilities: string[];
}): Promise<PermissionProfileDto> {
  return apiPost("/permission-profiles", payload);
}

export function updatePermissionProfile(
  id: string,
  payload: { name?: string; jobRole?: string; capabilities?: string[] },
): Promise<PermissionProfileDto> {
  return apiPatch(`/permission-profiles/${id}`, payload);
}

export function deletePermissionProfile(id: string): Promise<{ id: string; deleted: boolean }> {
  return apiDelete(`/permission-profiles/${id}`);
}
