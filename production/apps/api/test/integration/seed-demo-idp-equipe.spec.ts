import { mkdtempSync, rmSync } from "node:fs";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { sql, type Kysely } from "kysely";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, withTenant, type Database, type TenantContext } from "db";
import { AppModule } from "../../src/app.module.js";
import { KYSELY_BOOTSTRAP_DB, KYSELY_DB } from "../../src/db/db.module.js";
import { DocumentsTemporalClientService } from "../../src/modules/documents/documents-temporal-client.service.js";
import { insertTaxonomySeeds } from "../../src/modules/organizations/taxonomy.seed.js";
import { insertApprovalTierSeeds } from "../../src/modules/permissions/approval-tiers.seed.js";
import { PermissionProfilesService } from "../../src/modules/permissions/permission-profiles.service.js";
import { PipelinesService } from "../../src/modules/pipelines/pipelines.service.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { USUARIOS } from "../../scripts/seed-demo/dados.js";
import {
  cnpjFicticio,
  semearDemo,
  type RelatorioDaSemente,
} from "../../scripts/seed-demo/executar.js";

const TEMP_DB_NAME = "cmcrm_test_seed_demo_idp_equipe_spec";
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.join(here, "../../../../packages/db/migrations");

const withDbName = (connectionString: string, dbName: string): string => {
  const url = new URL(connectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
};

async function dropTempDatabase(migratorUrl: string): Promise<void> {
  const admin = new Client({ connectionString: migratorUrl });
  await admin.connect();
  try {
    // eslint-disable-next-line sonarjs/sql-queries
    await admin.query(`drop database if exists ${TEMP_DB_NAME} with (force)`);
  } finally {
    await admin.end();
  }
}

/**
 * CRM-SEED4 — a semente em modo "usuários do IdP" numa organização como a da demo 341: os usuários
 * já existem, já estão numa equipe própria ("Comercial", sem gestor) e não na equipe que a semente
 * conhece. Antes do conserto a semente criava uma equipe paralela, punha a gestora de gestora dela e
 * a decisão da alçada falhava com "aprovação não encontrada" (a gestora não era gestora de ninguém
 * que criou a proposta). Banco temporário próprio.
 */

describe("seed-demo: modo IdP com usuários já numa equipe própria (demo 341)", () => {
  let app: INestApplicationContext;
  let migratorDb: Kysely<Database>;
  let db: Kysely<Database>;
  let dirTemporario: string;
  const originais: Record<string, string | undefined> = {};
  let orgId = "";
  let usersTeams: UsersTeamsService;
  let ctxAdmin: TenantContext;
  const emailAdmin = USUARIOS.find((u) => u.chave === "admin")!.email;
  let rodada: RelatorioDaSemente;
  let equipeComercialId = "";

  const unico = async <T>(consulta: ReturnType<typeof sql<T>>): Promise<T> =>
    (await consulta.execute(migratorDb)).rows[0] as T;

  beforeAll(async () => {
    for (const chave of [
      "APP_DATABASE_URL",
      "BOOTSTRAP_DATABASE_URL",
      "MIGRATOR_DATABASE_URL",
      "FILESYSTEM_STORAGE_ROOT",
    ])
      originais[chave] = process.env[chave];
    const migratorUrl = withDbName(originais.MIGRATOR_DATABASE_URL!, TEMP_DB_NAME);
    await dropTempDatabase(originais.MIGRATOR_DATABASE_URL!);
    const admin = new Client({ connectionString: originais.MIGRATOR_DATABASE_URL });
    await admin.connect();
    try {
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`create database ${TEMP_DB_NAME}`);
    } finally {
      await admin.end();
    }
    migratorDb = createDb(createPool(migratorUrl, 2));
    const { error } = await new Migrator({
      db: migratorDb,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    }).migrateToLatest();
    if (error) throw error;
    await sql`grant usage on schema public to cmcrm_app`.execute(migratorDb);

    dirTemporario = mkdtempSync(path.join(tmpdir(), "seed-demo-idp-equipe-spec-"));
    process.env.APP_DATABASE_URL = withDbName(originais.APP_DATABASE_URL!, TEMP_DB_NAME);
    process.env.BOOTSTRAP_DATABASE_URL = withDbName(
      originais.BOOTSTRAP_DATABASE_URL!,
      TEMP_DB_NAME,
    );
    process.env.MIGRATOR_DATABASE_URL = migratorUrl;
    process.env.FILESYSTEM_STORAGE_ROOT = path.join(dirTemporario, "storage");

    app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
    (
      app.get(DocumentsTemporalClientService, { strict: false }) as unknown as {
        startProcessing: () => Promise<void>;
      }
    ).startProcessing = async () => undefined;
    db = app.get<Kysely<Database>>(KYSELY_DB, { strict: false });
    const bootstrapDb = app.get<Kysely<Database>>(KYSELY_BOOTSTRAP_DB, { strict: false });
    usersTeams = app.get(UsersTeamsService, { strict: false });

    // A organização EXISTENTE (a pareada com o PreSales): nome e slug próprios, nada de semente.
    orgId = (await sql<{ id: string }>`select gen_random_uuid()::text as id`.execute(migratorDb))
      .rows[0]!.id;
    await withTenant(bootstrapDb, { organizationId: orgId }, async (trx) => {
      await trx
        .insertInto("organizations")
        .values({
          id: orgId,
          name: "Organização existente do IdP",
          slug: "org-existente-idp",
          legal_name: "CloudMountain Demonstração Ltda",
          tax_id: cnpjFicticio("99900001"),
          country: "BR",
          timezone: "America/Sao_Paulo",
          currency: "BRL",
          cnae_secondary: JSON.stringify([]),
        })
        .execute();
      await app.get(PermissionProfilesService, { strict: false }).insertSystemProfiles(trx, orgId);
      await usersTeams.insertAdminUser(trx, {
        organizationId: orgId,
        email: emailAdmin,
        name: USUARIOS.find((u) => u.chave === "admin")!.nome,
        passwordHash: await hashPassword("Senha-descartavel-do-teste-0001!"),
      });
      await app.get(PipelinesService, { strict: false }).seedDefaultPipeline(trx, orgId);
      await insertApprovalTierSeeds(trx, orgId);
      await insertTaxonomySeeds(trx, orgId);
    });
    const adminId = (
      await sql<{ id: string }>`select id from users where email = ${emailAdmin}`.execute(
        migratorDb,
      )
    ).rows[0]!.id;
    ctxAdmin = { organizationId: orgId, userId: adminId, actorUserId: adminId };

    // Como no CMIaM: todos ativos, a equipe "Comercial" já existe SEM gestor com os três comerciais.
    equipeComercialId = (
      (await usersTeams.createTeam(ctxAdmin, { name: "Comercial" })) as unknown as { id: string }
    ).id;
    for (const def of USUARIOS.filter((u) => u.chave !== "admin")) {
      const comercial = ["gestora", "exec1", "exec2"].includes(def.chave);
      const convite = await usersTeams.inviteUser(ctxAdmin, {
        name: def.nome,
        email: def.email,
        permissionProfileSlug: def.perfil!,
        teamId: comercial ? equipeComercialId : undefined,
      });
      await sql`update users set status = 'ativo' where id = ${convite.id}`.execute(migratorDb);
    }
    rodada = await semearDemo(app, { organizacaoId: orgId });
  }, 900_000);

  afterAll(async () => {
    await app.close();
    await db.destroy();
    await app.get<Kysely<Database>>(KYSELY_BOOTSTRAP_DB, { strict: false }).destroy();
    await migratorDb.destroy();
    for (const [chave, valor] of Object.entries(originais)) {
      if (valor === undefined) delete process.env[chave];
      else process.env[chave] = valor;
    }
    rmSync(dirTemporario, { recursive: true, force: true });
    await dropTempDatabase(originais.MIGRATOR_DATABASE_URL!);
  }, 120_000);

  it("a semente completa, as alçadas são decididas pela gestora e as propostas seguem", async () => {
    expect(rodada.modo).toBe("idp");
    expect(rodada.faltantes).toEqual([]);
    expect(rodada.adiados).toEqual({});
    const r = await unico(sql<{ p: string; ap: string; env: string }>`
      select (select count(*) from proposals)::text as p,
             (select count(*) from approvals)::text as ap,
             (select count(*) from approval_items where status = 'aprovado')::text as env`);
    expect(Number(r.p)).toBe(9);
    expect(Number(r.ap)).toBeGreaterThan(0);
    expect(Number(r.env)).toBeGreaterThan(0);
  });

  it("usa a equipe que os usuários já têm: sem equipe paralela, gestora como gestor dela", async () => {
    const equipes = await unico(sql<{ n: string }>`
      select count(*)::text as n from teams where name = 'Comercial Corporativo e Governo'`);
    expect(equipes.n).toBe("0");
    const gestor = await unico(sql<{ email: string }>`
      select u.email from teams t join users u on u.id = t.manager_user_id where t.id = ${equipeComercialId}`);
    expect(gestor.email).toBe("mariana.costa@exemplo.invalid");
    const naEquipe = await unico(sql<{ n: string }>`
      select count(*)::text as n from users where team_id = ${equipeComercialId}`);
    expect(naEquipe.n).toBe("3");
  });
});
