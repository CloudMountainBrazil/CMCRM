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
  /** CRM-L14 (20b): há vínculo com o CMIaM — a conta só se reativa lá. Ausente em API antiga: tratar como vinculada. */
  linkedToCmiam?: boolean;
  /** `sub` da pessoa no CMIaM (só com vínculo ativo). */
  cmiamExternalId?: string | null;
  /** O que o CMIaM informa e o último login (só com vínculo ativo). */
  cmiamIdentity?: {
    status: "invited" | "active" | "suspended" | "disabled" | null;
    mfaEnrolled: boolean | null;
    origin: "invite" | "directory" | "product_import" | "temporary_password" | null;
    authSource: "cmiam" | "directory" | null;
    lastLoginAt: string | null;
  } | null;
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

export function listUsers(
  options: { includeInactive?: boolean; assignable?: boolean; eligibleOwner?: boolean } = {},
): Promise<UserDto[]> {
  if (options.includeInactive) return apiGet("/users?includeInactive=true");
  // CRM-VIDEO5 (D9): seletor de dono de OPORTUNIDADE — ativos com perfil comercial (mesma regra da
  // fila "Sem dono"). O servidor aplica; aqui só se pede.
  if (options.eligibleOwner) return apiGet("/users?eligibleOwner=true");
  // AUD-CMCRM-004: `assignable` = só ativos (seletores de dono); sem ele, o GET genérico.
  return apiGet(`/users${options.assignable ? "?assignable=true" : ""}`);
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

/** CMCRM-001: promove/rebaixa `role` (org_admin|member). Recusa rebaixar o ÚLTIMO org_admin ativo. */
export function setUserRole(
  userId: string,
  role: "org_admin" | "member",
): Promise<{ id: string; role: "org_admin" | "member" }> {
  return apiPost(`/users/${userId}/role`, { role });
}

export interface DeactivateUserResult {
  id: string;
  status: string;
  /**
   * F4 do doc 17: era `keycloakSessionRevoked`. O nome mudou junto com o mecanismo — o que é
   * derrubado agora são as linhas de `user_sessions` deste produto, não a sessão do realm.
   * Manter o nome antigo apontando para outro efeito seria pior do que renomear.
   */
  sessoesRevogadas: boolean;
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

export function previaDaRemocao(
  userId: string,
): Promise<{ podeFicar: string[]; recusa?: string | null }> {
  return apiGet(`/users/${userId}/remove-preview`);
}

export function removeUser(
  userId: string,
  payload: { reassignToUserId?: string },
): Promise<DeactivateUserResult & { credencialApagada: boolean; textoJobId?: string | null }> {
  return apiPost(`/users/${userId}/remove`, payload);
}

/**
 * F4 do doc 17 — a recuperação de senha deste produto: o administrador gera uma temporária.
 *
 * Não há auto-serviço por e-mail porque o CMCRM não tem remetente de sistema (toda saída de
 * e-mail não saía do próprio CMCRM) — a pendência está registrada no doc 22. A senha volta
 * NO RETORNO, uma única vez, para quem administra repassar por um canal fora daqui. É o mesmo
 * caminho do convite, e pelo mesmo motivo.
 */
export function redefinirSenha(
  userId: string,
): Promise<{ id: string; email: string; name: string; temporaryPassword: string }> {
  return apiPost(`/users/${userId}/redefinir-senha`, {});
}

export function listTeams(): Promise<TeamDto[]> {
  return apiGet("/teams");
}

export function createTeam(
  payload: {
    name: string;
    description?: string;
    managerUserId?: string;
  },
  chave?: string,
): Promise<unknown> {
  return apiPost("/teams", payload, chave);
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

export function createPermissionProfile(
  payload: {
    name: string;
    jobRole?: string;
    capabilities: string[];
  },
  chave?: string,
): Promise<PermissionProfileDto> {
  return apiPost("/permission-profiles", payload, chave);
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

/** Link de primeiro acesso por e-mail, só para quem ainda não entrou (R1-06). */
export function enviarConvite(userId: string): Promise<{ enviadoPara: string }> {
  return apiPost(`/users/${userId}/enviar-convite`, {});
}
