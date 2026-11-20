import { createHash } from "node:crypto";

/**
 * `entry_version` das entradas de catálogo (CMIaM F4, regra única 5; doc 03 R10): `"sha256:" +
 * hex(SHA-256(JCS))`, onde JCS é a canonicalização da RFC 8785 da entrada de R10 SEM `entry_version`,
 * `assigned_count` e `approval_ref_count` (contagens mudam sem a entrada mudar), com `capabilities` e
 * `permissions` ordenadas. É a função ÚNICA: R04 e R05 conferem `expected_entry_version` com ela, e
 * R10 a usará para emitir o campo. O CMIaM trata o valor como opaco, então o que importa é que o
 * mesmo conteúdo dê sempre a mesma versão e qualquer mudança de conteúdo (inclusive por migration)
 * dê outra.
 */

/** Campos que ficam FORA do hash (regra 5). */
const EXCLUDED_FROM_VERSION: ReadonlySet<string> = new Set([
  "entry_version",
  "assigned_count",
  "approval_ref_count",
]);
const SORTED_ARRAYS: ReadonlySet<string> = new Set(["capabilities", "permissions"]);

function compareUtf16(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** JCS (RFC 8785) para o subconjunto JSON que o catálogo usa: objeto, array, string, boolean, null, inteiro. */
export function jcs(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("JCS não admite número não finito");
    // A serialização de número do ECMAScript é a que a RFC 8785 manda.
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => jcs(v)).join(",")}]`;
  if (typeof value === "object") {
    // Chaves em ordem de unidades de código UTF-16: é a ordem padrão do `sort()` sobre strings.
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => compareUtf16(a, b));
    const members = entries.map(([k, v]) => JSON.stringify(k) + ":" + jcs(v));
    return "{" + members.join(",") + "}";
  }
  throw new TypeError("JCS não admite este tipo");
}

/** A versão da entrada. `entry` é a entrada de R10 (com ou sem os campos excluídos: eles são removidos aqui). */
export function computeEntryVersion(entry: Record<string, unknown>): string {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entry)) {
    if (EXCLUDED_FROM_VERSION.has(key)) continue;
    body[key] =
      SORTED_ARRAYS.has(key) && Array.isArray(value) ? [...(value as string[])].sort() : value;
  }
  return `sha256:${createHash("sha256").update(jcs(body), "utf8").digest("hex")}`;
}

/** Colunas de `permission_profiles` que formam a entrada. */
export interface ProfileEntryRow {
  id: string;
  slug: string;
  name: string;
  job_role: string | null;
  is_system: boolean;
  data_scope: string;
  capabilities: string[];
}

/** Colunas de `teams` que formam a entrada. */
export interface TeamEntryRow {
  id: string;
  name: string;
  is_active: boolean;
  manager_user_id: string | null;
}

/** Entrada `permission_profile` de R10 (sem as contagens). Mude aqui e em R10 ao mesmo tempo, nunca em um só. */
export function permissionProfileEntry(row: ProfileEntryRow): Record<string, unknown> {
  return {
    kind: "permission_profile",
    catalog_id: row.id,
    slug: row.slug,
    name: row.name,
    job_title: row.job_role,
    is_system: row.is_system,
    edit_policy: "name_and_capabilities",
    deletable: !row.is_system,
    data_scope: row.data_scope,
    capabilities: [...row.capabilities].sort(),
  };
}

/** Entrada `team` de R10 (sem a contagem). */
export function teamEntry(row: TeamEntryRow): Record<string, unknown> {
  return {
    kind: "team",
    catalog_id: row.id,
    name: row.name,
    is_active: row.is_active,
    manager_local_user_id: row.manager_user_id,
  };
}

export const permissionProfileEntryVersion = (row: ProfileEntryRow): string =>
  computeEntryVersion(permissionProfileEntry(row));
export const teamEntryVersion = (row: TeamEntryRow): string => computeEntryVersion(teamEntry(row));
