import type { BadgeVariant } from "design-system";
import type { UserDto } from "../../api/users-teams.js";

export interface BadgeInfo {
  label: string;
  variant: BadgeVariant;
}

export function userStatusBadge(user: UserDto): BadgeInfo {
  return user.status === "convite-pendente"
    ? { label: "Convite pendente", variant: "warning" }
    : { label: "Ativo", variant: "success" };
}

export function userProfileLabel(user: UserDto): string {
  if (user.role === "org_admin") return "Administrador da Organização";
  return user.permissionProfileName ?? "—";
}

export function userTeamLabel(user: UserDto): string {
  return user.teamName ?? "—";
}
