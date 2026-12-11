import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AccountObjectionsModule } from "../../src/modules/account-objections/account-objections.module.js";
import { AccountObjectionsService } from "../../src/modules/account-objections/account-objections.service.js";
import { CompaniesController } from "../../src/modules/companies/companies.controller.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { CompanyProductsModule } from "../../src/modules/company-products/company-products.module.js";
import { CompanyProductsService } from "../../src/modules/company-products/company-products.service.js";
import { EnrichmentModule } from "../../src/modules/enrichment/enrichment.module.js";
import { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-L12 (dono, 10/12/2026) — a LISTA de empresas libera a fila "sem responsável" para o
 * Executivo e o Visualizador; a FICHA (e as sub-rotas de leitura que ela chama ao abrir) seguia o
 * recorte estrito e dava 404 (caso HML73). Agora a leitura segue o critério da lista: empresa
 * própria OU sem dono. Empresa de OUTRA pessoa continua 404; ESCRITA continua só do dono.
 */
describe("CRM-L12: ficha de empresa sem dono para Executivo e Visualizador", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let execA: SyntheticUser;
  let execB: SyntheticUser;
  let vis: SyntheticUser;
  let gestor: SyntheticUser;
  let diretor: SyntheticUser;
  let admin: SyntheticUser;
  let semDono: string;
  let deB: string;
  let deA: string;
  let deVis: string;
  let companies: CompaniesService;
  let controller: CompaniesController;
  let enrichment: EnrichmentService;
  let objections: AccountObjectionsService;
  let products: CompanyProductsService;

  async function member(email: string, slug: string): Promise<SyntheticUser> {
    const user = await createSyntheticUser(org, email, "member");
    await assignProfileBySlug(org, user.id, slug);
    return user;
  }

  async function is404(run: () => Promise<unknown>): Promise<boolean> {
    try {
      await run();
      return false;
    } catch (error) {
      if (error instanceof NotFoundException) return true;
      throw error;
    }
  }

  /** Abre a ficha e cada sub-rota de LEITURA como `viewer`; `true` = respondeu 404. */
  async function leituras(
    viewer: SyntheticUser,
    company: string,
  ): Promise<Record<string, boolean>> {
    const ctx = tenantOf(org, viewer);
    return {
      ficha: await is404(() => controller.findById(ctx, viewer.email, company)),
      enriquecimento: await is404(() =>
        enrichment.getCompanyEnrichment(ctx, company, viewer.email),
      ),
      execucoes: await is404(() => enrichment.listRuns(ctx, company, viewer.email)),
      objecoes: await is404(async () => {
        // a lista de objeções devolve vazio (não 404) fora do recorte: vazio + empresa existente
        const rows = await objections.list(ctx, company, viewer.email);
        if (rows.length === 0) throw new NotFoundException();
      }),
      produtos: await is404(() => products.list(ctx, company, viewer.email)),
    };
  }

  const TODAS_ABREM = {
    ficha: false,
    enriquecimento: false,
    execucoes: false,
    objecoes: false,
    produtos: false,
  };
  const TODAS_404 = {
    ficha: true,
    enriquecimento: true,
    execucoes: true,
    objecoes: true,
    produtos: true,
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-l12");
    execA = await member("exec-a@teste.cmcrm", "executivo-comercial");
    execB = await member("exec-b@teste.cmcrm", "executivo-comercial");
    vis = await member("vis@teste.cmcrm", "visualizador");
    gestor = await member("gestor@teste.cmcrm", "gestor-comercial");
    diretor = await member("diretor@teste.cmcrm", "diretor-comercial");
    admin = await createSyntheticUser(org, "admin@teste.cmcrm", "org_admin");

    const db = getMigratorDb();
    semDono = await createSyntheticCompany(org, "Empresa sem dono L12");
    deA = await createSyntheticCompany(org, "Empresa da A L12");
    deB = await createSyntheticCompany(org, "Empresa da B L12");
    deVis = await createSyntheticCompany(org, "Empresa do Visualizador L12");
    await db
      .updateTable("companies")
      .set({ owner_user_id: execA.id })
      .where("id", "=", deA)
      .execute();
    await db
      .updateTable("companies")
      .set({ owner_user_id: execB.id })
      .where("id", "=", deB)
      .execute();
    // objeção em cada empresa, para a lista distinguir "recortado" de "sem linhas"
    for (const company of [semDono, deA, deB, deVis]) {
      await db
        .insertInto("account_objections")
        .values({
          organization_id: org.id,
          company_id: company,
          opportunity_id: null,
          source_type: "manual",
          text: "preço",
          status: "aberta",
        })
        .execute();
    }

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
        EnrichmentModule,
        AccountObjectionsModule,
        CompanyProductsModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    companies = app.get(CompaniesService);
    controller = app.get(CompaniesController);
    enrichment = app.get(EnrichmentService);
    objections = app.get(AccountObjectionsService);
    products = app.get(CompanyProductsService);
  }, 90000);

  afterAll(async () => {
    await app?.close();
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("Executivo (acessa a fila de oportunidades sem dono) abre a ficha e as sub-rotas de leitura de empresa SEM dono (200)", async () => {
    expect(await leituras(execA, semDono)).toEqual(TODAS_ABREM);
  });

  it("CRM-L12b: Visualizador (sem acesso à fila) volta a 404 na empresa sem dono, e abre só a própria", async () => {
    expect(await leituras(vis, semDono)).toEqual(TODAS_404);
    const db = getMigratorDb();
    await db
      .updateTable("companies")
      .set({ owner_user_id: vis.id })
      .where("id", "=", deVis)
      .execute();
    expect(await leituras(vis, deVis)).toEqual(TODAS_ABREM);
  });

  it("Executivo abre a própria e recebe 404 na de OUTRO dono (ficha e sub-rotas)", async () => {
    expect(await leituras(execA, deA)).toEqual(TODAS_ABREM);
    expect(await leituras(execA, deB)).toEqual(TODAS_404);
    expect(await leituras(vis, deB)).toEqual(TODAS_404);
  });

  it("ESCRITA não muda: Executivo e Visualizador não editam a empresa sem dono", async () => {
    for (const who of [execA, vis]) {
      const ctx = tenantOf(org, who);
      expect(
        await is404(() => companies.update(ctx, semDono, { name: "alterada" }, who.email)),
      ).toBe(true);
      expect(await is404(() => enrichment.setManualField(ctx, semDono, "x", "y", who.email))).toBe(
        true,
      );
      // guardas de vínculo/escrita de outros módulos seguem estritos (findById sem `read`)
      expect(await is404(() => companies.findById(ctx, semDono, who.email))).toBe(true);
    }
    const ctxA = tenantOf(org, execA);
    expect((await companies.update(ctxA, deA, { name: "Empresa da A L12" }, execA.email)).id).toBe(
      deA,
    );
  });

  it.each([
    ["Administrador", () => admin],
    ["Diretor", () => diretor],
    ["Gestor", () => gestor],
  ])("%s: sem mudança (abre sem dono, de qualquer dono, e edita)", async (_n, who) => {
    for (const company of [semDono, deA, deB, deVis]) {
      expect(await leituras(who(), company)).toEqual(TODAS_ABREM);
    }
  });
});
