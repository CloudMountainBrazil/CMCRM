import { ForbiddenException } from "@nestjs/common";
import { sql, type RawBuilder, type Transaction } from "kysely";
import type { Database, TenantContext } from "db";
import { isOwnRowsProfile } from "../permissions/row-scope.js";

export interface Quem {
  userId: string;
  email: string;
  role: string;
  profileSlug: string | null;
  dataScope: "legacy" | "own";
}

export async function quemE(trx: Transaction<Database>, c: TenantContext): Promise<Quem> {
  const user = await trx
    .selectFrom("users")
    .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
    .select([
      "users.id",
      "users.email",
      "users.role",
      "permission_profiles.slug as profileSlug",
      "permission_profiles.data_scope as dataScope",
    ])
    .where("users.id", "=", c.actorUserId ?? null)
    .executeTakeFirst();
  if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
  return {
    userId: user.id,
    email: user.email,
    role: user.role,
    profileSlug: user.profileSlug ?? null,
    dataScope: user.dataScope ?? "own",
  };
}

export const ehGestor = (q: Quem) => q.role === "org_admin" || q.profileSlug === "gestor-comercial";

/** Mesmo recorte dos leads, aplicado à coluna de quem cuida HOJE (carteira atual). */
export function naCarteira(q: Quem, responsavel: RawBuilder<unknown>): RawBuilder<boolean> {
  if (q.role === "org_admin") return sql<boolean>`true`;
  if (q.profileSlug === "gestor-comercial")
    return sql<boolean>`coalesce(${responsavel} in (select u.id from users u join teams t on t.id = u.team_id where t.manager_user_id = ${q.userId}), false)`;
  if (q.profileSlug !== "pre-vendas" && q.dataScope === "legacy" && !isOwnRowsProfile(q))
    return sql<boolean>`true`;
  return sql<boolean>`coalesce(${responsavel} = ${q.userId}::uuid, false)`;
}
