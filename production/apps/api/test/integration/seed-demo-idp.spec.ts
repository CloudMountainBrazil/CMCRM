import { mkdtempSync, readdirSync, rmSync } from "node:fs";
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
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { DocumentsTemporalClientService } from "../../src/modules/documents/documents-temporal-client.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { insertTaxonomySeeds } from "../../src/modules/organizations/taxonomy.seed.js";
import { insertApprovalTierSeeds } from "../../src/modules/permissions/approval-tiers.seed.js";
import { PermissionProfilesService } from "../../src/modules/permissions/permission-profiles.service.js";
import { PipelinesService } from "../../src/modules/pipelines/pipelines.service.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { EMPRESAS, OPORTUNIDADES, USUARIOS } from "../../scripts/seed-demo/dados.js";
import {
  cnpjFicticio,
  semearDemo,
  type RelatorioDaSemente,
} from "../../scripts/seed-demo/executar.js";
import { prepararVideo } from "../../scripts/seed-demo/preparar-video.js";
import { NOMES_REAIS_PROIBIDOS, TERMOS_RETIRADOS } from "./seed-demo-nomes-reais.js";

/**
 * K-CRM-SEED2 — a semente no modo "usuários do IdP", dentro de uma organização EXISTENTE com os
 * usuários já criados (como o CMIaM entrega), e o passo `--preparar-video`. Banco temporário próprio.
 *
 * Prova: (a) nenhuma conta nem senha criada pela semente; (b) personagens resolvidos por e-mail;
 * (c) faltantes listados e a 2ª rodada completa sem duplicar; (d) o preparo arquiva e desativa sem
 * DELETE e sem tocar a trilha; (e) nenhum nome real.
 */

const TEMP_DB_NAME = "cmcrm_test_seed_demo_idp_spec";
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

const FALTANTES_NO_INICIO = ["helena.duarte@exemplo.invalid", "mariana.costa@exemplo.invalid"];
const CONTAGEM = [
  "users",
  "companies",
  "people",
  "leads",
  "opportunities",
  "proposals",
  "tasks",
  "activities",
  "calendar_events",
  "sales_targets",
  "documents",
  "automation_rules",
] as const;

describe("seed-demo: modo usuários do IdP e preparo do vídeo", () => {
  let app: INestApplicationContext;
  let migratorDb: Kysely<Database>;
  let db: Kysely<Database>;
  let dirTemporario: string;
  const originais: Record<string, string | undefined> = {};
  let orgId = "";
  let usersTeams: UsersTeamsService;
  let ctxAdmin: TenantContext;
  const emailAdmin = USUARIOS.find((u) => u.chave === "admin")!.email;

  let rodada1: RelatorioDaSemente;
  let rodada2: RelatorioDaSemente;
  let rodada3: RelatorioDaSemente;
  let usuariosAntes: string;
  let usuariosDepoisDaRodada1: string;
  let contagemRodada1: Record<string, number>;
  let contagemRodada2: Record<string, number>;
  let contagemRodada3: Record<string, number>;

  const unico = async <T>(consulta: ReturnType<typeof sql<T>>): Promise<T> =>
    (await consulta.execute(migratorDb)).rows[0] as T;
  const contar = async (): Promise<Record<string, number>> => {
    const out: Record<string, number> = {};
    for (const t of CONTAGEM)
      out[t] = Number(
        (
          await sql<{ n: string }>`select count(*)::text as n from ${sql.table(t)}`.execute(
            migratorDb,
          )
        ).rows[0]!.n,
      );
    return out;
  };
  const retrato = async (): Promise<string> =>
    (
      await sql<{ h: string }>`
        select md5(string_agg(id::text || email || coalesce(password_hash, '') || status, ',' order by email)) as h from users`.execute(
        migratorDb,
      )
    ).rows[0]!.h;

  /** Cria como o IdP entrega: usuário já ativo na organização (a semente nunca faz isto). */
  const provisionarUsuario = async (def: {
    nome: string;
    email: string;
    perfil: string | null;
  }) => {
    const convite = await usersTeams.inviteUser(ctxAdmin, {
      name: def.nome,
      email: def.email,
      permissionProfileSlug: def.perfil!,
    });
    await sql`update users set status = 'ativo' where id = ${convite.id}`.execute(migratorDb);
    return convite.id as string;
  };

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

    dirTemporario = mkdtempSync(path.join(tmpdir(), "seed-demo-idp-spec-"));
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

    // Usuários do IdP já existentes, exceto Helena e Mariana (esperam o conserto CRM-SCOPE).
    for (const def of USUARIOS.filter(
      (u) => u.chave !== "admin" && !FALTANTES_NO_INICIO.includes(u.email),
    ))
      await provisionarUsuario(def);

    usuariosAntes = await retrato();
    rodada1 = await semearDemo(app, { organizacaoId: orgId });
    usuariosDepoisDaRodada1 = await retrato();
    contagemRodada1 = await contar();

    for (const def of USUARIOS.filter((u) => FALTANTES_NO_INICIO.includes(u.email)))
      await provisionarUsuario(def);
    rodada2 = await semearDemo(app, { organizacaoId: orgId });
    contagemRodada2 = await contar();
    rodada3 = await semearDemo(app, { organizacaoId: orgId });
    contagemRodada3 = await contar();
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

  it("(a) não cria conta nem senha e não deixa arquivo de senhas", () => {
    expect(rodada1.modo).toBe("idp");
    expect(rodada1.organizacaoCriada).toBe(false);
    expect(rodada1.contagens.usuarios!.criados).toBe(0);
    expect(usuariosDepoisDaRodada1).toBe(usuariosAntes); // ids, e-mails, hashes e status intactos
    expect(readdirSync(dirTemporario).filter((n) => n !== "storage")).toEqual([]); // só o armazenamento de documentos; nenhum arquivo de senhas
    expect(JSON.stringify([rodada1, rodada2])).not.toMatch(/senha|password/i);
  });

  it("(b) resolve os personagens pelo e-mail, na organização existente", async () => {
    expect(rodada1.organizacaoId).toBe(orgId);
    expect(rodada1.contas.map((c) => c.email).sort()).toEqual(
      USUARIOS.map((u) => u.email)
        .filter((e) => !FALTANTES_NO_INICIO.includes(e))
        .sort(),
    );
    const organizacoes = await unico(
      sql<{ n: string }>`select count(*)::text as n from organizations`,
    );
    expect(Number(organizacoes.n)).toBe(1);
    const dono = await unico(sql<{ n: string }>`
      select count(*)::text as n from opportunities o join users u on u.id = o.owner_user_id
      where u.email = 'diego.pereira@exemplo.invalid'`);
    expect(Number(dono.n)).toBeGreaterThan(0);
    const equipe = await unico(sql<{ n: string }>`
      select count(*)::text as n from users where team_id = (select id from teams where name = 'Comercial Corporativo e Governo')`);
    expect(Number(equipe.n)).toBe(3);
  });

  it("(c) lista os faltantes, semeia o resto e a 2ª rodada completa sem duplicar", async () => {
    expect(rodada1.faltantes.map((f) => f.email).sort()).toEqual(FALTANTES_NO_INICIO);
    expect(Object.keys(rodada1.adiados).length).toBeGreaterThan(0);
    expect(contagemRodada1.companies!).toBeGreaterThan(0);
    expect(contagemRodada1.companies!).toBeLessThan(EMPRESAS.length);
    // Nada de registro sem dono: o que depende de Helena/Mariana ficou para a rodada seguinte.
    expect(contagemRodada1.sales_targets).toBe(0);

    expect(rodada2.faltantes).toEqual([]);
    expect(rodada2.adiados).toEqual({});
    expect(contagemRodada2.companies).toBe(EMPRESAS.length);
    expect(contagemRodada2.people).toBe(EMPRESAS.length * 2);
    expect(contagemRodada2.opportunities).toBeGreaterThanOrEqual(OPORTUNIDADES.length);
    expect(contagemRodada2.proposals).toBe(9);
    expect(contagemRodada2.sales_targets).toBe(12);
    expect(contagemRodada2.calendar_events).toBe(10);
    expect(contagemRodada2.documents).toBe(4);
    const duplicadas = await unico(sql<{ n: string }>`
      select (select count(*) from (select name from companies group by name having count(*) > 1) a)
           + (select count(*) from (select name, company_id from opportunities group by 1, 2 having count(*) > 1) b)
           + (select count(*) from (select title from calendar_events group by title having count(*) > 1) c) as n`);
    expect(Number(duplicadas.n)).toBe(0);
    const semDono = await unico(sql<{ n: string }>`
      select count(*)::text as n from opportunities where owner_user_id is null`);
    expect(semDono.n).toBe("0");

    // A 3ª rodada não grava nada.
    for (const [entidade, c] of Object.entries(rodada3.contagens))
      expect(c.criados, `entidade ${entidade}`).toBe(0);
    expect(contagemRodada3).toEqual(contagemRodada2);
    const equipeGestora = await unico(sql<{ n: string }>`
      select count(*)::text as n from teams t join users u on u.id = t.manager_user_id
      where u.email = 'mariana.costa@exemplo.invalid'`);
    expect(Number(equipeGestora.n)).toBe(1);
  });

  it("(d) --preparar-video arquiva e desativa sem DELETE e sem tocar a trilha", async () => {
    const companies = app.get(CompaniesService, { strict: false });
    const opps = app.get(OpportunitiesService, { strict: false });
    const tasks = app.get(TasksService, { strict: false });
    const leads = app.get(LeadsService, { strict: false });
    const base = EMPRESAS[0]!;
    const donoId = ctxAdmin.userId!;
    const empresa = (await companies.create(ctxAdmin, emailAdmin, {
      name: "[T0612] Empresa de teste",
      legalName: "[T0612] Empresa de teste",
      taxId: cnpjFicticio("99900777"),
      sector: base.setor,
      segment: base.segmento,
      type: "prospect",
      ownerUserId: donoId,
      relationshipStatus: "em prospecção",
      potential: "baixo",
      origin: "teste",
      tags: ["demo-ficticio"],
    })) as unknown as { id: string };
    // Empresa de teste SEM negócio: essa o produto arquiva.
    await companies.create(ctxAdmin, emailAdmin, {
      name: "[T0612] Empresa sem negócio",
      legalName: "[T0612] Empresa sem negócio",
      taxId: cnpjFicticio("99900778"),
      sector: base.setor,
      segment: base.segmento,
      type: "prospect",
      ownerUserId: donoId,
      relationshipStatus: "em prospecção",
      potential: "baixo",
      origin: "teste",
      tags: ["demo-ficticio"],
    });
    await opps.create(ctxAdmin, emailAdmin, {
      name: "[HML59] Oportunidade de teste",
      companyId: empresa.id,
      dealType: "nova_venda",
      ownerUserId: donoId,
      origin: "manual",
      value: 1000,
      currency: "BRL",
    } as never);
    await tasks.create(ctxAdmin, emailAdmin, {
      title: "[T0612] Tarefa de teste",
      assigneeUserId: donoId,
      priority: "media",
      dueAt: new Date(Date.now() + 86_400_000).toISOString(),
      origin: "manual",
    } as never);
    await leads.create(
      ctxAdmin,
      {
        contactName: "[HML59] Lead de teste",
        origin: "manual",
        channelHandle: "hml59@exemplo.invalid",
        message: "lead de teste",
        ownerUserId: donoId,
      } as never,
      emailAdmin,
    );
    await provisionarUsuario({
      nome: "T0612 Conta",
      email: "t0612-conta@exemplo.invalid",
      perfil: "visualizador",
    });
    await provisionarUsuario({
      nome: "HML Conta",
      email: "hml59-conta@exemplo.invalid",
      perfil: "visualizador",
    });

    const tabelasDeTrilha = ["audit_log", "approval_items", "opportunity_stage_history"];
    const retratoDaTrilha = async (): Promise<Record<string, { n: string; h: string }>> => {
      const out: Record<string, { n: string; h: string }> = {};
      for (const t of tabelasDeTrilha)
        out[t] = (
          await sql<{ n: string; h: string }>`
            select count(*)::text as n, coalesce(md5(string_agg(to_jsonb(x)::text, ',' order by to_jsonb(x)::text)), '') as h
            from ${sql.table(t)} x`.execute(migratorDb)
        ).rows[0]!;
      return out;
    };
    const linhasDaTrilhaAntes = await sql<{
      j: string;
    }>`select to_jsonb(a)::text as j from audit_log a`.execute(migratorDb);
    const antes = await retratoDaTrilha();
    const totaisAntes = await contar();
    const demais = await unico(
      sql<{ n: string }>`select count(*)::text as n from companies where name not like '[%'`,
    );

    const r = await prepararVideo(app, { organizacaoId: orgId });

    expect(r.arquivados.empresas).toEqual(["[T0612] Empresa sem negócio"]);
    // Oportunidade não é arquivada nem excluída: fica listada para renomear pela tela.
    expect(r.arquivados.oportunidades).toBeUndefined();
    const oppDeTeste = await unico(
      sql<{ id: string }>`select id from opportunities where name like '[HML59]%'`,
    );
    expect(r.renomearPelaTela).toEqual([
      { id: oppDeTeste.id, titulo: "[HML59] Oportunidade de teste" },
    ]);
    expect(r.arquivados.tarefas).toEqual(["[T0612] Tarefa de teste"]);
    expect(r.arquivados.leads).toEqual(["[HML59] Lead de teste"]);
    expect(r.desativados.sort()).toEqual([
      "hml59-conta@exemplo.invalid",
      "t0612-conta@exemplo.invalid",
    ]);
    // A empresa com oportunidade aberta (a de teste, que fica à mostra) o produto não arquiva.
    expect(r.recusados).toHaveLength(1);
    expect(r.recusados[0]).toContain('empresas "[T0612] Empresa de teste"');
    expect(r.recusados[0]).toContain("oportunidade aberta");

    // Nada foi apagado: as mesmas linhas continuam lá, só marcadas.
    expect(await contar()).toEqual(totaisAntes);
    const marcas = await unico(sql<{ e: string; o: string; t: string; l: string; u: string }>`
      select (select count(*) from companies where name like '[T0612]%' and archived_at is not null)::text as e,
             (select count(*) from opportunities where deleted_at is not null)::text as o,
             (select count(*) from tasks where title like '[T0612]%' and archived_at is not null)::text as t,
             (select count(*) from leads where contact_name like '[HML59]%' and archived_at is not null)::text as l,
             (select count(*) from users where status = 'inativo')::text as u`);
    expect(marcas).toEqual({ e: "1", o: "0", t: "1", l: "1", u: "2" });
    // O elenco e a semente continuam ativos e visíveis.
    const intactos = await unico(sql<{ n: string; a: string }>`
      select count(*) filter (where archived_at is null)::text as n, count(*) filter (where archived_at is not null)::text as a
      from companies where name not like '[%'`);
    expect(Number(intactos.n)).toBe(Number(demais.n));
    expect(intactos.a).toBe("0");

    // Trilha: toda linha que existia continua idêntica; só o produto acrescentou as suas.
    const depoisDasLinhas = await sql<{
      j: string;
    }>`select to_jsonb(a)::text as j from audit_log a`.execute(migratorDb);
    const depois = new Set(depoisDasLinhas.rows.map((x) => x.j));
    for (const l of linhasDaTrilhaAntes.rows)
      expect(depois.has(l.j), "linha de audit_log alterada").toBe(true);
    const apos = await retratoDaTrilha();
    expect(Number(apos.audit_log!.n)).toBeGreaterThanOrEqual(Number(antes.audit_log!.n));
    expect(apos.approval_items).toEqual(antes.approval_items);
    expect(apos.opportunity_stage_history).toEqual(antes.opportunity_stage_history);
    // O preparo é idempotente: de novo, não há o que arquivar.
    const outra = await prepararVideo(app, { organizacaoId: orgId });
    expect(outra.arquivados).toEqual({});
    expect(outra.desativados).toEqual([]);
    expect(outra.renomearPelaTela).toEqual(r.renomearPelaTela);
  });

  it("(e) nenhum nome real nem e-mail fora de @exemplo.invalid na organização semeada", async () => {
    const texto = (
      await sql<{ t: string }>`
        select lower(concat_ws(' ', name, legal_name, domain, segment, sector, tags::text, origin)) as t from companies
        union all select lower(concat_ws(' ', name, title, emails::text, phones::text, notes)) from people
        union all select lower(concat_ws(' ', name, email)) from users
        union all select lower(concat_ws(' ', name, next_action, risks::text)) from opportunities
        union all select lower(concat_ws(' ', contact_name, channel_handle, message)) from leads
        union all select lower(concat_ws(' ', title, description)) from tasks
        union all select lower(concat_ws(' ', subject, notes)) from activities
        union all select lower(concat_ws(' ', title, description, location)) from calendar_events
        union all select lower(concat_ws(' ', code, name, description, category)) from products
        union all select lower(concat_ws(' ', name, legal_name, slug)) from organizations
        union all select lower(file_name) from documents
        union all select lower(conditions) from proposals`.execute(migratorDb)
    ).rows
      .map((r) => r.t)
      .join("\n");
    for (const nome of NOMES_REAIS_PROIBIDOS)
      expect(texto, `nome real: ${nome}`).not.toContain(nome);
    for (const termo of TERMOS_RETIRADOS)
      expect(texto, `termo retirado: ${termo}`).not.toContain(termo);
    for (const antigo of ["henrique", "thiago", "brandão", "patrícia moreira"])
      expect(texto, `elenco antigo: ${antigo}`).not.toContain(antigo);
    const emails = texto
      .replaceAll(/[{},"']/g, " ")
      .split(/\s+/)
      .filter((trecho) => trecho.includes("@"));
    expect(emails.length).toBeGreaterThan(30);
    for (const e of emails) expect(e.endsWith("@exemplo.invalid"), e).toBe(true);
  });
});
