import type { BadgeVariant } from "./ui.js";
import type { UserDto } from "../../api/users-teams.js";

export interface BadgeInfo {
  label: string;
  variant: BadgeVariant;
}

/** Rótulo de `users.status` — fonte única do selo da lista e da Trilha de auditoria. */
export const USER_STATUS_LABEL: Record<string, string> = {
  ativo: "Ativo",
  "convite-pendente": "Convite pendente",
  inativo: "Desativado",
  removido: "Removido",
};

/** Fase 1 do doc 14: `users.status` passou a ter 4 estados (migration 0037). */
export function userStatusBadge(user: UserDto): BadgeInfo {
  switch (user.status) {
    case "convite-pendente":
      return {
        label: USER_STATUS_LABEL["convite-pendente"] ?? "Convite pendente",
        variant: "warning",
      };
    case "inativo":
      return { label: USER_STATUS_LABEL.inativo ?? "Desativado", variant: "inactive" };
    case "removido":
      return { label: USER_STATUS_LABEL.removido ?? "Removido", variant: "danger" };
    default:
      return { label: USER_STATUS_LABEL.ativo ?? "Ativo", variant: "success" };
  }
}

// CMCRM-021: "Perfil" e "role" são dois conceitos distintos (role é org_admin|member, a
// fronteira binária do OrgAdminGuard; perfil é o recorte fino de capacidades,
// permission_profile_id). Esta função misturava os dois — um org_admin com perfil real
// "Diretor Comercial" aparecia como "Administrador da Organização" na coluna Perfil, e a
// contagem em Perfis de acesso (que soma por permission_profile_id) parecia "errada" por
// contar só 1 enquanto a lista mostrava 3 "Administrador da Organização". Perfil mostra
// sempre o perfil real; a role tem coluna própria (`userRoleLabel`).
export function userProfileLabel(user: UserDto): string {
  return user.permissionProfileName ?? "—";
}

export function userRoleLabel(user: UserDto): string {
  return user.role === "org_admin" ? "Administrador da Organização" : "Membro";
}

export function userTeamLabel(user: UserDto): string {
  return user.teamName ?? "—";
}
