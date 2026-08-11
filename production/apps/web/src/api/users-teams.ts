import { apiGet, apiPatch, apiPost } from "./client.js";

export interface UserDto {
  id: string;
  name: string;
  email: string;
  role: "org_admin" | "member";
  status: "ativo" | "convite-pendente";
  teamId: string | null;
  teamName: string | null;
  permissionProfileId: string | null;
  permissionProfileSlug: string | null;
  permissionProfileName: string | null;
}

export interface TeamDto {
  id: string;
  name: string;
  description: string | null;
  managerUserId: string | null;
  managerName: string | null;
  memberCount: number;
}

export interface PermissionProfileRowDto {
  category: string;
  level: string;
  restricted?: boolean;
}

export interface PermissionProfileDto {
  id: string;
  slug: string;
  name: string;
  job_role: string | null;
  permissions: PermissionProfileRowDto[];
  created_at: string;
}

export interface InviteUserPayload {
  name: string;
  email: string;
  permissionProfileSlug: string;
  teamId?: string;
}

export function listUsers(): Promise<UserDto[]> {
  return apiGet("/users");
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

export function listPermissionProfiles(): Promise<PermissionProfileDto[]> {
  return apiGet("/permission-profiles");
}
