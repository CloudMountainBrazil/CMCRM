import { randomUUID } from "node:crypto";
import { createDb, createPool, withTenant, type Database, type TenantContext } from "db";
import type { Kysely } from "kysely";

/**
 * Duas conexões deliberadamente distintas, espelhando exatamente o que a aplicação real usa
 * (`apps/api/src/db/db.module.ts`):
 * - `migratorDb`: role `cmcrm_migrator`, dona dos objetos, ignora RLS — só para setup/
 *   teardown de fixtures de teste (mesmo padrão de `scripts/seed-dev-tenant.ts`). NUNCA usado
 *   para as asserções em si — usar isto para verificar isolamento provaria só que RLS existe
 *   na definição da tabela, não que o caminho real da aplicação a respeita.
 * - `appDb`: role `cmcrm_app`, RLS-forçado, o MESMO caminho que `apps/api` usa em produção
 *   via `withTenant()`. Toda asserção de isolamento cross-tenant deve passar por aqui.
 */
let migratorDb: Kysely<Database> | undefined;
let appDb: Kysely<Database> | undefined;

export function getMigratorDb(): Kysely<Database> {
  if (!migratorDb) {
    const url = process.env.MIGRATOR_DATABASE_URL;
    if (!url) throw new Error("MIGRATOR_DATABASE_URL ausente — test/setup.ts não rodou?");
    migratorDb = createDb(createPool(url, 3));
  }
  return migratorDb;
}

export function getAppDb(): Kysely<Database> {
  if (!appDb) {
    const url = process.env.APP_DATABASE_URL;
    if (!url) throw new Error("APP_DATABASE_URL ausente — test/setup.ts não rodou?");
    appDb = createDb(createPool(url, 5));
  }
  return appDb;
}

export async function closeTestDbConnections(): Promise<void> {
  await migratorDb?.destroy();
  await appDb?.destroy();
  migratorDb = undefined;
  appDb = undefined;
}

export interface SyntheticOrg {
  id: string;
  slug: string;
  name: string;
}

export interface SyntheticUser {
  id: string;
  email: string;
  role: string;
}

/**
 * Cria organização sintética via `cmcrm_migrator` (bypassa RLS por necessidade — não há
 * tenant de contexto antes da organização existir, mesmo motivo de `cmcrm_bootstrap` em
 * produção). Prefixo `test-` + UUID garante que fixtures de teste nunca colidem com dado
 * real nem entre execuções concorrentes do mesmo arquivo de spec.
 */
export async function createSyntheticOrg(namePrefix: string): Promise<SyntheticOrg> {
  const id = randomUUID();
  const slug = `${namePrefix}-${id.slice(0, 8)}`;
  await getMigratorDb()
    .insertInto("organizations")
    .values({ id, name: `${namePrefix} (teste Fase 2)`, slug })
    .execute();
  return { id, slug, name: namePrefix };
}

export async function createSyntheticUser(
  org: SyntheticOrg,
  email: string,
  role: "org_admin" | "member" = "member",
): Promise<SyntheticUser> {
  const row = await getMigratorDb()
    .insertInto("users")
    .values({ organization_id: org.id, email, name: email, role })
    .returning(["id", "email", "role"])
    .executeTakeFirstOrThrow();
  return row;
}

export async function deleteSyntheticOrg(orgId: string): Promise<void> {
  // `on delete cascade` cobre a maioria das tabelas filhas (migrations 0002+) — deixamos o
  // banco fazer o trabalho em vez de listar tabela por tabela aqui (acopla o teste ao schema
  // além do necessário).
  await getMigratorDb().deleteFrom("organizations").where("id", "=", orgId).execute();
}

export function tenantOf(org: SyntheticOrg, user?: SyntheticUser): TenantContext {
  return { organizationId: org.id, userId: user?.id, actorUserId: user?.id };
}

export { withTenant };
