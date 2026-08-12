import type { BadgeVariant } from "design-system";
import type { UserDto } from "../../api/users-teams.js";

export interface BadgeInfo {
  label: string;
  variant: BadgeVariant;
}

/** Fase 1 do doc 14: `users.status` passou a ter 4 estados (migration 0037). */
export function userStatusBadge(user: UserDto): BadgeInfo {
  switch (user.status) {
    case "convite-pendente":
      return { label: "Convite pendente", variant: "warning" };
    case "inativo":
      return { label: "Desativado", variant: "inactive" };
    case "removido":
      return { label: "Removido", variant: "danger" };
    default:
      return { label: "Ativo", variant: "success" };
  }
}

export function userProfileLabel(user: UserDto): string {
  if (user.role === "org_admin") return "Administrador da Organização";
  return user.permissionProfileName ?? "—";
}

export function userTeamLabel(user: UserDto): string {
  return user.teamName ?? "—";
}
