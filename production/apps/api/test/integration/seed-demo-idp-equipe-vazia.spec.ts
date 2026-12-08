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

const TEMP_DB_NAME = "cmcrm_test_seed_demo_idp_equipe_vazia_spec";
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
 * CRM-SEED6 — o estado EXATO da demo 341 depois de rodadas parciais: a equipe "Comercial" tem os
 * vendedores e NENHUM gestor; as equipes da semente ("Comercial Corporativo e Governo", gestora
 * Mariana; "Engenharia de Pré-venda", gestor Rafael) já existem VAZIAS, criadas por rodadas
 * anteriores. Antes do conserto a semente reconhecia a equipe vazia pelo nome ("já existe") e nunca
 * tocava na "Comercial": a Mariana seguia sem ser gestora direta do Diego. Agora a equipe do papel
 * é decidida pelos membros. Banco temporário próprio.
 */

describe("seed-demo: modo IdP com equipes vazias de rodada parcial e vendedores na Comercial sem gestor (demo 341)", () => {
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
  let idPresales = "";
  let equipeCorporativoId = "";
  let equipePrevendaId = "";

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

    dirTemporario = mkdtempSync(path.join(tmpdir(), "seed-demo-idp-equipe-vazia-spec-"));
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
      const comercial = ["gestora", "exec1", "exec2", "presales"].includes(def.chave);
      const convite = await usersTeams.inviteUser(ctxAdmin, {
        name: def.nome,
        email: def.email,
        permissionProfileSlug: def.perfil!,
        teamId: comercial ? equipeComercialId : undefined,
      });
      await sql`update users set status = 'ativo' where id = ${convite.id}`.execute(migratorDb);
      if (def.chave === "presales") idPresales = convite.id;
    }
    // Rodadas parciais anteriores: as equipes da semente já existem, vazias, com seus gestores.
    const idGestora = (
      await sql<{
        id: string;
      }>`select id from users where email = 'mariana.costa@exemplo.invalid'`.execute(migratorDb)
    ).rows[0]!.id;
    equipeCorporativoId = (
      (await usersTeams.createTeam(ctxAdmin, {
        name: "Comercial Corporativo e Governo",
      })) as unknown as { id: string }
    ).id;
    equipePrevendaId = (
      (await usersTeams.createTeam(ctxAdmin, {
        name: "Engenharia de Pré-venda",
      })) as unknown as { id: string }
    ).id;
    await usersTeams.updateTeam(ctxAdmin, equipeCorporativoId, { managerUserId: idGestora });
    await usersTeams.updateTeam(ctxAdmin, equipePrevendaId, { managerUserId: idPresales });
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

  it("a Comercial (onde os vendedores estão) fica com a Mariana de gestora", async () => {
    expect(rodada.faltantes).toEqual([]);
    const r = await unico(sql<{ gestor: string | null }>`
      select u.email as gestor from teams t left join users u on u.id = t.manager_user_id
       where t.id = ${equipeComercialId}`);
    expect(r.gestor).toBe("mariana.costa@exemplo.invalid");
    expect(rodada.avisos.some((a) => a.includes("já tem outro gestor"))).toBe(false);
  });

  it("a alçada do Diego tem a Mariana de gestora direta; o que a semente decidiu, ela decidiu", async () => {
    const diego = await unico(sql<{ gestor: string | null }>`
      select g.email as gestor from users d
        join teams t on t.id = d.team_id left join users g on g.id = t.manager_user_id
       where d.email = 'diego.pereira@exemplo.invalid'`);
    expect(diego.gestor).toBe("mariana.costa@exemplo.invalid");
    const r = await unico(sql<{ n: string; mari: string }>`
      select count(*)::text as n,
             count(*) filter (where d.email = 'mariana.costa@exemplo.invalid')::text as mari
        from approval_items ai join users d on d.id = ai.decided_by_user_id
       where ai.status = 'aprovado'`);
    expect(Number(r.n)).toBeGreaterThan(0);
    expect(r.mari).toBe(r.n);
    const pendente = await unico(sql<{ n: string }>`
      select count(*)::text as n from approval_items ai
        join approvals a on a.id = ai.approval_id
        join users dono on dono.id = a.requested_by_user_id
       where ai.status = 'pendente' and dono.email = 'diego.pereira@exemplo.invalid'`);
    expect(Number(pendente.n)).toBeGreaterThan(0); // a alçada que a Mariana aprova ao vivo no vídeo
  });

  it("as equipes vazias de rodada anterior ficam como estavam (trilha), com seus gestores", async () => {
    const r = await sql<{ id: string; membros: string; gestor: string | null }>`
      select t.id::text as id, (select count(*) from users m where m.team_id = t.id)::text as membros,
             u.email as gestor
        from teams t left join users u on u.id = t.manager_user_id
       where t.id in (${equipeCorporativoId}, ${equipePrevendaId})`.execute(migratorDb);
    expect(r.rows).toHaveLength(2);
    for (const e of r.rows) expect(e.membros).toBe("0");
    expect(r.rows.find((e) => e.id === equipeCorporativoId)!.gestor).toBe(
      "mariana.costa@exemplo.invalid",
    );
    expect(r.rows.find((e) => e.id === equipePrevendaId)!.gestor).toBe(
      "rafael.albuquerque@exemplo.invalid",
    );
  });

  it("segunda rodada sobre o mesmo banco: EXIT limpo, nada duplicado", async () => {
    const antes = await unico(sql<{ t: string; p: string; ap: string; au: string }>`
      select (select count(*) from tasks)::text as t, (select count(*) from proposals)::text as p,
             (select count(*) from approvals)::text as ap,
             (select count(*) from approval_items where decided_at is not null)::text as au`);
    const segunda = await semearDemo(app, { organizacaoId: orgId });
    expect(segunda.faltantes).toEqual([]);
    const depois = await unico(sql<{ t: string; p: string; ap: string; au: string }>`
      select (select count(*) from tasks)::text as t, (select count(*) from proposals)::text as p,
             (select count(*) from approvals)::text as ap,
             (select count(*) from approval_items where decided_at is not null)::text as au`);
    expect(depois).toEqual(antes);
  });
});
