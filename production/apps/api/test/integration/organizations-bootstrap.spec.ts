import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promises as fs } from "node:fs";
import { Client } from "pg";
import { sql, type Kysely } from "kysely";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { DbModule, KYSELY_BOOTSTRAP_DB, KYSELY_DB } from "../../src/db/db.module.js";
import {
  bootstrapLink,
  setMode,
} from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import { OrganizationsModule } from "../../src/modules/organizations/organizations.module.js";

/**
 * Bloqueador 5 da prontidão comercial do CMCRM: `POST /organizations/bootstrap` — o caminho do
 * primeiro cliente (instalação por cliente, on-premise, banco virgem) — nunca teve um teste
 * automatizado. Rodou uma vez, à mão, numa auditoria.
 *
 * **Por que este arquivo sobe um Postgres próprio, e não usa o `cmcrm_test` compartilhado.**
 * `hasAnyOrganization()` é um singleton GLOBAL (nenhum `organization_id` de contexto — não há
 * tenant antes do primeiro existir). O resto da suíte povoa `cmcrm_test` com organizações
 * sintéticas via `createSyntheticOrg` (que insere direto, sem passar pelo bootstrap real) — um
 * teste que precisa de "banco SEM organização nenhuma" não pode compartilhar esse banco sem
 * depender da ordem/limpeza de outros arquivos. Este arquivo cria e migra do zero um banco
 * TEMPORÁRIO no mesmo cluster de teste (porta 5546, mesmas credenciais de `.env.test`), aponta
 * a app real para ele durante os próprios testes, e descarta ao fim — com DROP também no
 * INÍCIO, para uma queda no meio de uma execução anterior não deixar a próxima presa num
 * "database already exists" (critério: roda duas vezes seguidas sem lixo).
 */

const TEMP_DB_NAME = "cmcrm_test_bootstrap_spec";
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.join(here, "../../../../packages/db/migrations");

function withDbName(connectionString: string, dbName: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

async function dropTempDatabase(migratorUrl: string): Promise<void> {
  const admin = new Client({ connectionString: migratorUrl });
  await admin.connect();
  try {
    // WITH (FORCE): PG18 mede aqui; derruba qualquer conexão remanescente de uma execução
    // anterior interrompida, em vez de falhar com "database is being accessed by other users".
    // eslint-disable-next-line sonarjs/sql-queries
    await admin.query(`drop database if exists ${TEMP_DB_NAME} with (force)`);
  } finally {
    await admin.end();
  }
}

describe("organizations: bootstrap do primeiro cliente, contra banco virgem (Supertest)", () => {
  let app: NestFastifyApplication;
  let tempMigratorUrl: string;
  let originalAppUrl: string;
  let originalBootstrapUrl: string;
  let originalAllowMultiple: string | undefined;

  const ADMIN_SENHA = "Bootstrap-Primeiro-Cliente-2026!";
  // 14 dígitos repetidos: `isValidCnpj()` (cnpj.util.ts) recusa ANTES de qualquer chamada de
  // rede — `tryEnrich()` curto-circuita para `null`, então o bootstrap não depende da
  // BrasilAPI estar no ar nem torna o teste não-determinístico.
  const CNPJ_SEM_ENRIQUECIMENTO = "00000000000000";

  beforeAll(async () => {
    if (
      !process.env.MIGRATOR_DATABASE_URL ||
      !process.env.APP_DATABASE_URL ||
      !process.env.BOOTSTRAP_DATABASE_URL
    ) {
      throw new Error("variáveis de banco de teste ausentes — test/setup.ts não rodou?");
    }
    originalAppUrl = process.env.APP_DATABASE_URL;
    originalBootstrapUrl = process.env.BOOTSTRAP_DATABASE_URL;
    originalAllowMultiple = process.env.ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE;
    // O caminho que o primeiro cliente de verdade recebe é o de PRODUÇÃO: sem a flag de
    // e2e/dev que desliga o singleton. `delete` NÃO bastaria — `ConfigModule.forRoot()` (linha
    // abaixo) recarrega `apps/api/.env` por dentro, e o `.env` de desenvolvimento deste host
    // TEM `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true` (achado medido rodando este teste sem
    // este comentário: a chave voltava sozinha depois do `delete`, porque dotenv só preenche
    // chave AUSENTE — nunca sobrescreve uma já presente). Por isso o valor vai para "false"
    // explícito, não apagado: aí a recarga não tem chave ausente para preencher.
    process.env.ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE = "false";

    tempMigratorUrl = withDbName(process.env.MIGRATOR_DATABASE_URL, TEMP_DB_NAME);
    await dropTempDatabase(process.env.MIGRATOR_DATABASE_URL);
    const admin = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL });
    await admin.connect();
    try {
      // `TEMP_DB_NAME` é uma constante do módulo (linha 33), nunca entrada externa/usuário —
      // DDL de banco não aceita bind parameter para identificador, mesmo padrão/justificativa
      // já usado em migrate-lifecycle.spec.ts (linha 51) e packages/db/scripts/bootstrap-roles.ts.
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`create database ${TEMP_DB_NAME}`);
    } finally {
      await admin.end();
    }

    // Schema real: as mesmas migrations que `migrate:test:up` roda, contra o banco novo.
    const migratorDb = createDb(createPool(tempMigratorUrl, 1));
    try {
      const migrator = new Migrator({
        db: migratorDb,
        provider: new FileMigrationProvider({ fs, path, migrationFolder }),
      });
      const { error, results } = await migrator.migrateToLatest();
      if (error) {
        console.error(results);
        throw error;
      }
      // `bootstrap:test:roles` só sincroniza a senha das roles (cluster-wide, já existem) e
      // concede USAGE no schema deste banco para `cmcrm_app` — a única concessão que nenhuma
      // migration faz (`cmcrm_bootstrap` já recebe USAGE dentro da migration 0003).
      await sql`grant usage on schema public to cmcrm_app`.execute(migratorDb);
    } finally {
      await migratorDb.destroy();
    }

    // A app real aponta para o banco temporário — nunca para o `cmcrm_test` compartilhado.
    process.env.APP_DATABASE_URL = withDbName(originalAppUrl, TEMP_DB_NAME);
    process.env.BOOTSTRAP_DATABASE_URL = withDbName(originalBootstrapUrl, TEMP_DB_NAME);

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, OrganizationsModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    // `app.close()` NÃO destrói os dois pools do `DbModule` — eles são valores de
    // `useFactory`, sem `onModuleDestroy`. Sem isto, o `DROP DATABASE ... WITH (FORCE)` abaixo
    // derruba conexões ainda vivas dos pools `cmcrm_app`/`cmcrm_bootstrap` por baixo do próprio
    // `pg`, e a exceção não tem quem escute — vira "Uncaught Exception" no relatório do Vitest
    // mesmo com os 4 testes verdes (achado medido rodando este arquivo pela primeira vez).
    const kyselyDb = app.get<Kysely<Database>>(KYSELY_DB);
    const kyselyBootstrapDb = app.get<Kysely<Database>>(KYSELY_BOOTSTRAP_DB);
    await app.close();
    await kyselyDb.destroy();
    await kyselyBootstrapDb.destroy();

    process.env.APP_DATABASE_URL = originalAppUrl;
    process.env.BOOTSTRAP_DATABASE_URL = originalBootstrapUrl;
    if (originalAllowMultiple === undefined)
      delete process.env.ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE;
    else process.env.ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE = originalAllowMultiple;

    await dropTempDatabase(process.env.MIGRATOR_DATABASE_URL!);
  });

  function bootstrapPayload(email: string) {
    return {
      admin: {
        nomeCompleto: "Fundadora do Primeiro Cliente",
        email,
        senha: ADMIN_SENHA,
      },
      organization: {
        nomeExibicao: "Primeiro Cliente",
        razaoSocial: "Primeiro Cliente Comércio Ltda",
        cnpj: CNPJ_SEM_ENRIQUECIMENTO,
        pais: "BR",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Comercial" }],
    };
  }

  it("banco sem organização nenhuma: bootstrap cria a organização real e devolve id + slug", async () => {
    const statusAntes = await request(app.getHttpServer())
      .get("/organizations/bootstrap-status")
      .expect(200);
    expect(statusAntes.body).toEqual({ hasAnyOrganization: false });

    const res = await request(app.getHttpServer())
      .post("/organizations/bootstrap")
      .send(bootstrapPayload("fundadora@primeiro-cliente.test"))
      .expect(201);

    expect(typeof res.body.organizationId).toBe("string");
    expect(res.body.organizationId.length).toBeGreaterThan(0);
    expect(typeof res.body.slug).toBe("string");
    expect(res.body.slug.startsWith("primeiro-cliente-")).toBe(true);

    const statusDepois = await request(app.getHttpServer())
      .get("/organizations/bootstrap-status")
      .expect(200);
    expect(statusDepois.body).toEqual({ hasAnyOrganization: true });
  });

  it("o administrador criado autentica de verdade e vem com o papel org_admin", async () => {
    const login = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "fundadora@primeiro-cliente.test", senha: ADMIN_SENHA })
      .expect(200);

    expect(typeof login.body.accessToken).toBe("string");
    expect(typeof login.body.refreshToken).toBe("string");
    expect(login.body.user.email).toBe("fundadora@primeiro-cliente.test");
    expect(login.body.user.role).toBe("org_admin");
    // Ordem do dono (19/09/2026): a senha do bootstrap é escolha de quem instala, não do dono
    // do sistema — o fundador precisa trocá-la no primeiro login, igual ao convidado.
    expect(login.body.mustChangePassword).toBe(true);
  });

  it("as sementes do bootstrap existem de verdade no banco: perfis, pipeline, taxonomias e alçadas", async () => {
    const migratorDb = createDb(createPool(tempMigratorUrl, 1));
    try {
      const org = await migratorDb
        .selectFrom("organizations")
        .select(["id"])
        .executeTakeFirstOrThrow();

      // insertSystemProfiles: os 5 perfis de sistema (SYSTEM_PROFILE_SEEDS), nenhum excluível.
      const profiles = await migratorDb
        .selectFrom("permission_profiles")
        .select(["slug", "is_system", "data_scope"])
        .where("organization_id", "=", org.id)
        .execute();
      expect(profiles).toHaveLength(5);
      expect(profiles.every((p) => p.is_system)).toBe(true);
      // CMIaM F1 (migration 0122): perfil de sistema é sempre `legacy`, também em organização nova.
      expect(profiles.every((p) => p.data_scope === "legacy")).toBe(true);
      expect(new Set(profiles.map((p) => p.slug))).toEqual(
        new Set([
          "executivo-comercial",
          "gestor-comercial",
          "diretor-comercial",
          "pre-vendas",
          "visualizador",
        ]),
      );

      // seedDefaultPipeline: o pipeline padrão "Vendas Diretas" com as 7 etapas do funil.
      const pipeline = await migratorDb
        .selectFrom("pipelines")
        .select(["id", "name", "is_default"])
        .where("organization_id", "=", org.id)
        .executeTakeFirstOrThrow();
      expect(pipeline.name).toBe("Vendas Diretas");
      expect(pipeline.is_default).toBe(true);
      const stages = await migratorDb
        .selectFrom("stages")
        .select(["key"])
        .where("pipeline_id", "=", pipeline.id)
        .execute();
      expect(stages).toHaveLength(7);

      // insertTaxonomySeeds: as listas de escolha (TAXONOMY_SEEDS) — `loss_reason` nasce vazia
      // de propósito (doc 14 §1.2 princípio 5), por isso não aparece aqui.
      const taxonomyKinds = await migratorDb
        .selectFrom("taxonomy_terms")
        .select(["kind"])
        .where("organization_id", "=", org.id)
        .execute();
      expect(new Set(taxonomyKinds.map((t) => t.kind))).toEqual(
        new Set([
          "lead_origin",
          "company_type",
          "task_priority",
          "proposal_status",
          "contact_stance",
          "contact_influence",
        ]),
      );

      // insertApprovalTierSeeds: as 3 faixas (APPROVAL_TIER_SEEDS) — 0-15% automática, 15-30%
      // Gestor Comercial, 30-50% Diretor Comercial.
      const tiers = await migratorDb
        .selectFrom("approval_tiers")
        .select(["level", "auto_approve", "required_capability"])
        .where("organization_id", "=", org.id)
        .orderBy("level")
        .execute();
      expect(tiers).toHaveLength(3);
      expect(tiers[0]).toMatchObject({ level: 1, auto_approve: true, required_capability: null });
      expect(tiers[1]).toMatchObject({
        level: 2,
        auto_approve: false,
        required_capability: "approvals.decide",
      });
      expect(tiers[2]).toMatchObject({
        level: 3,
        auto_approve: false,
        required_capability: "approvals.decide.exception",
      });
    } finally {
      await migratorDb.destroy();
    }
  });

  it("segunda chamada ao bootstrap, em modo de PRODUÇÃO (sem ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true): recusada", async () => {
    expect(process.env.ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE).not.toBe("true");

    const res = await request(app.getHttpServer())
      .post("/organizations/bootstrap")
      .send(bootstrapPayload("segundo-fundador@primeiro-cliente.test"))
      .expect(409);

    expect(res.body.message).toMatch(/já possui uma organização.*single-shot/);

    // Nenhuma organização duplicada — o cliente real recebe exatamente isto: uma instalação,
    // uma organização, para sempre.
    const migratorDb = createDb(createPool(tempMigratorUrl, 1));
    try {
      const orgs = await migratorDb.selectFrom("organizations").select(["id"]).execute();
      expect(orgs).toHaveLength(1);
    } finally {
      await migratorDb.destroy();
    }
  });

  it("modo integrado (CMIaM): cria sem senha, ninguém entra por senha e a conta aceita o vínculo", async () => {
    // Segunda organização no mesmo banco temporário: só o teste usa a flag de várias.
    process.env.ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE = "true";
    const email = "integrada@segundo-cliente.test";
    const base = bootstrapPayload(email);
    const semSenha = { ...base, admin: { nomeCompleto: base.admin.nomeCompleto, email } };
    const enviar = (corpo: object) =>
      request(app.getHttpServer()).post("/organizations/bootstrap").send(corpo);

    // o caminho das instalações de hoje não muda: sem a marca, a senha é obrigatória
    await enviar(semSenha).expect(400);
    // e a marca com senha é recusada, não ignorada
    await enviar({ ...base, modoIntegrado: true }).expect(400);

    const res = await enviar({ ...semSenha, modoIntegrado: true }).expect(201);
    const organizationId = res.body.organizationId as string;
    process.env.ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE = "false";

    const migratorDb = createDb(createPool(tempMigratorUrl, 1));
    try {
      const dono = await migratorDb
        .selectFrom("users")
        .select([
          "id",
          "password_hash",
          "password_changed_at",
          "must_change_password",
          "role",
          "status",
          "is_master_email",
        ])
        .where("organization_id", "=", organizationId)
        .executeTakeFirstOrThrow();
      expect(dono).toMatchObject({
        password_hash: null,
        password_changed_at: null,
        must_change_password: false,
        role: "org_admin",
        status: "ativo",
        is_master_email: true,
      });
      const historico = await migratorDb
        .selectFrom("password_history")
        .select("id")
        .where("user_id", "=", dono.id)
        .execute();
      expect(historico).toHaveLength(0);

      for (const senha of [ADMIN_SENHA, "x"]) {
        await request(app.getHttpServer()).post("/auth/login").send({ email, senha }).expect(401);
      }

      const iam = createDb(
        createPool(withDbName(process.env.IAM_ADMIN_DATABASE_URL!, TEMP_DB_NAME), 1),
      );
      try {
        await setMode(iam, organizationId, "preparing", "teste");
        await expect(
          bootstrapLink(
            iam,
            organizationId,
            { accountLinkId: randomUUID(), externalId: randomUUID(), localUserId: dono.id },
            "teste",
          ),
        ).resolves.toEqual({ outcome: "created" });
      } finally {
        await iam.destroy();
      }
    } finally {
      await migratorDb.destroy();
    }
  });
});
