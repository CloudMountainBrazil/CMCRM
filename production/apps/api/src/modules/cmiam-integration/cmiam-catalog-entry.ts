import { computeEntryVersion } from "@cmiam/product-sdk";

/**
 * Entradas de catálogo do CMCRM (CMIaM F4, doc 03 R10 a R13) e a versão delas.
 *
 * `entry_version` é "sha256:" + hex(SHA-256(JCS RFC 8785 da entrada de R10)), sem `entry_version`,
 * `assigned_count` e `approval_ref_count`, com `capabilities` e `permissions` ordenadas (regra única
 * 5 do plano F4). A função é a do SDK (`computeEntryVersion`, `@cmiam/product-sdk` 0.2.0), a MESMA
 * que o CMIaM e o CMPCP usam e que os vetores do SDK provam: este módulo não calcula hash nem
 * canonicaliza nada, só monta a entrada a partir das linhas e entrega a ela. R04 e R05 conferem
 * `expected_entry_version` com ela, R10 a emite e R12/R13 a conferem. O CMIaM trata o valor como
 * opaco, então o que importa é que o mesmo conteúdo dê sempre a mesma versão e qualquer mudança de
 * conteúdo (inclusive por migration) dê outra.
 */
export { computeEntryVersion };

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

/** Capacidade como R10 a declara (`risk_class` é do produto: `administrative` ou `normal`; nenhuma é `full_view`). */
export interface CatalogCapability {
  key: string;
  label: string;
  category: string;
  risk_class: "normal" | "administrative";
  available: boolean;
}

/**
 * `catalog_hash`: resumo do catálogo inteiro (capacidades declaradas e a versão de cada entrada). Muda
 * quando qualquer entrada ou capacidade muda, inclusive por migration. Reusa `computeEntryVersion`
 * para não haver uma segunda canonicalização no produto: as duas listas são de textos (a de
 * capacidades é ordenada pelo próprio SDK; a de entradas, aqui).
 */
export function catalogHash(
  capabilities: readonly CatalogCapability[],
  entries: ReadonlyArray<{ kind: string; catalog_id: string; entry_version: string }>,
): string {
  return computeEntryVersion({
    kind: "catalog",
    product: "cmcrm",
    capabilities: capabilities.map((c) => `${c.key}|${c.risk_class}|${c.available}`),
    entries: entries.map((e) => `${e.kind}|${e.catalog_id}|${e.entry_version}`).sort(),
  });
}
