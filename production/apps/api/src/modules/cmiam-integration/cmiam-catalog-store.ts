import type { Transaction } from "kysely";
import type { Database } from "db";
import { CAPABILITY_CATALOG } from "../permissions/capability.js";
import {
  catalogHash,
  permissionProfileEntry,
  permissionProfileEntryVersion,
  teamEntry,
  teamEntryVersion,
  type CatalogCapability,
  type ProfileEntryRow,
  type TeamEntryRow,
} from "./cmiam-catalog-entry.js";

type Trx = Transaction<Database>;

/** Capacidades administrativas do CMCRM (doc 03 §6): atribuí-las por R02 ou R04 dá `ADMIN_SCOPE_REQUIRED`. */
export const ADMIN_CAPABILITIES: readonly string[] = [
  "ai.governance",
  "approvals.decide.exception",
];

/** Perfil com capacidade administrativa (doc 03 §6): só R05 o atribui; R11/R12 que o concedem exigem administrador. */
export function isAdministrative(capabilities: readonly string[]): boolean {
  return capabilities.some((c) => ADMIN_CAPABILITIES.includes(c));
}

/** As capacidades de `capabilities` que `before` não tinha e que são administrativas (a concessão de R12). */
export function addedAdministrative(before: readonly string[], after: readonly string[]): string[] {
  return after.filter((c) => ADMIN_CAPABILITIES.includes(c) && !before.includes(c));
}

/** As capacidades como R10 as declara: `risk_class` é do produto e nenhuma é `full_view` (o `data_scope` é do perfil). */
export function declaredCapabilities(): CatalogCapability[] {
  return CAPABILITY_CATALOG.map((c) => ({
    key: c.key,
    label: c.label,
    category: c.category,
    risk_class: ADMIN_CAPABILITIES.includes(c.key) ? "administrative" : "normal",
    available: true,
  }));
}

const PROFILE_COLUMNS = [
  "id",
  "slug",
  "name",
  "job_role",
  "is_system",
  "data_scope",
  "capabilities",
] as const;

function asCapabilityList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((c): c is string => typeof c === "string") : [];
}

/** Perfil desta organização (RLS e filtro explícito); `forUpdate` o trava para editar ou excluir. */
export async function readProfile(
  trx: Trx,
  organizationId: string,
  profileId: string,
  forUpdate = false,
): Promise<ProfileEntryRow | null> {
  const query = trx
    .selectFrom("permission_profiles")
    .select([...PROFILE_COLUMNS])
    .where("id", "=", profileId)
    .where("organization_id", "=", organizationId);
  const row = await (forUpdate ? query.forUpdate() : query).executeTakeFirst();
  return row ? { ...row, capabilities: asCapabilityList(row.capabilities) } : null;
}

export async function readTeam(
  trx: Trx,
  organizationId: string,
  teamId: string,
  forUpdate = false,
): Promise<(TeamEntryRow & { description: string | null }) | null> {
  const query = trx
    .selectFrom("teams")
    .select(["id", "name", "description", "is_active", "manager_user_id"])
    .where("id", "=", teamId)
    .where("organization_id", "=", organizationId);
  return (await (forUpdate ? query.forUpdate() : query).executeTakeFirst()) ?? null;
}

/** `assigned_count` soma `ativo`, `convite-pendente` e `inativo` (doc 03 R10); conta removida não conta. */
const COUNTED_STATUSES = ["ativo", "convite-pendente", "inativo"] as const;

export async function countProfileAssigned(trx: Trx, profileId: string): Promise<number> {
  const row = await trx
    .selectFrom("users")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("permission_profile_id", "=", profileId)
    .where("status", "in", [...COUNTED_STATUSES])
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

/** A entrada de R10 de um perfil, com as contagens e a versão. */
export async function profileCatalogEntry(
  trx: Trx,
  row: ProfileEntryRow,
): Promise<Record<string, unknown>> {
  return {
    ...permissionProfileEntry(row),
    assigned_count: await countProfileAssigned(trx, row.id),
    // O CMCRM não tem referência de aprovação a perfil (as faixas de alçada citam capacidade, não perfil).
    approval_ref_count: 0,
    entry_version: permissionProfileEntryVersion(row),
  };
}

/** R10: todas as entradas (perfis e equipes), as capacidades declaradas e o `catalog_hash`. */
export async function readCatalog(
  trx: Trx,
  organizationId: string,
): Promise<Record<string, unknown>> {
  const profiles = (
    await trx
      .selectFrom("permission_profiles")
      .select([...PROFILE_COLUMNS])
      .where("organization_id", "=", organizationId)
      .orderBy("id")
      .execute()
  ).map((p) => ({ ...p, capabilities: asCapabilityList(p.capabilities) }));
  const teams = await trx
    .selectFrom("teams")
    .select(["id", "name", "is_active", "manager_user_id"])
    .where("organization_id", "=", organizationId)
    .orderBy("id")
    .execute();

  const profileCounts = new Map<string, number>();
  const teamCounts = new Map<string, number>();
  const users = await trx
    .selectFrom("users")
    .select(["permission_profile_id", "team_id"])
    .where("organization_id", "=", organizationId)
    .where("status", "in", [...COUNTED_STATUSES])
    .execute();
  for (const u of users) {
    if (u.permission_profile_id) {
      profileCounts.set(
        u.permission_profile_id,
        (profileCounts.get(u.permission_profile_id) ?? 0) + 1,
      );
    }
    if (u.team_id) teamCounts.set(u.team_id, (teamCounts.get(u.team_id) ?? 0) + 1);
  }

  const entries: Array<Record<string, unknown>> = [
    ...profiles.map((p) => ({
      ...permissionProfileEntry(p),
      assigned_count: profileCounts.get(p.id) ?? 0,
      approval_ref_count: 0,
      entry_version: permissionProfileEntryVersion(p),
    })),
    ...teams.map((t) => ({
      ...teamEntry(t),
      assigned_count: teamCounts.get(t.id) ?? 0,
      entry_version: teamEntryVersion(t),
    })),
  ];
  const capabilities = declaredCapabilities();
  return {
    product: "cmcrm",
    catalog_hash: catalogHash(
      capabilities,
      entries.map((e) => ({
        kind: e["kind"] as string,
        catalog_id: e["catalog_id"] as string,
        entry_version: e["entry_version"] as string,
      })),
    ),
    capabilities,
    entries,
  };
}
