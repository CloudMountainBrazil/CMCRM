import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AccountIntelligenceTemporalClientService } from "../../src/modules/account-intelligence/account-intelligence-temporal-client.service.js";
import { AiRunsController } from "../../src/modules/ai-runs/ai-runs.controller.js";
import { AiRunsModule } from "../../src/modules/ai-runs/ai-runs.module.js";
import { CompaniesController } from "../../src/modules/companies/companies.controller.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Conceito 13.5: valor só nas oportunidades a que a pessoa está vinculada. A inteligência da conta
 * entregava números, riscos e o texto da IA (gerado com tudo) a quem não via o negócio. Sem IA: o
 * cliente Temporal é substituído e a análise "gerada" é gravada direto no cache.
 */
describe("Inteligência da conta respeita o alcance de oportunidades e tarefas", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let companies: CompaniesController;
  let list: CompaniesService;
  let aiRuns: AiRunsController;
  let vendedor: SyntheticUser;
  let preVendas: SyntheticUser;
  let gestor: SyntheticUser;
  let admin: SyntheticUser;
  let mista: string;
  let semNegocio: string;
  let runId: string;
  const TEXTO = "Texto da IA que cita o Negocio Alheio de 500 mil";

  async function conta(name: string): Promise<string> {
    const id = await createSyntheticCompany(org, name, {});
    await getMigratorDb()
      .updateTable("companies")
      .set({ owner_user_id: vendedor.id })
      .where("id", "=", id)
      .execute();
    return id;
  }

  async function analiseEmCache(companyId: string): Promise<string> {
    const output = JSON.stringify({ executiveSummary: TEXTO });
    const run = await getMigratorDb()
      .insertInto("ai_runs")
      .values({
        organization_id: org.id,
        agent_key: "inteligencia-conta",
        trigger_type: "manual",
        mode: "real",
        target_type: "company",
        target_id: companyId,
        status: "concluido",
        output,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await getMigratorDb()
      .insertInto("account_intelligence_snapshots")
      .values({
        organization_id: org.id,
        company_id: companyId,
        ai_run_id: run.id,
        sections: output,
        sow_percent: "40",
        generated_at: new Date().toISOString(),
      })
      .execute();
    return run.id;
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("intel-alcance");
    vendedor = await createSyntheticUser(org, "vendedor-intel@teste.cmcrm", "member");
    preVendas = await createSyntheticUser(org, "prevendas-intel@teste.cmcrm", "member");
    gestor = await createSyntheticUser(org, "gestor-intel@teste.cmcrm", "member");
    admin = await createSyntheticUser(org, "admin-intel@teste.cmcrm", "org_admin");
    const outro = await createSyntheticUser(org, "outro-intel@teste.cmcrm", "member");
    await assignProfileBySlug(org, vendedor.id, "executivo-comercial");
    await assignProfileBySlug(org, preVendas.id, "pre-vendas");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    await assignProfileBySlug(org, outro.id, "executivo-comercial");
    const equipe = await createSyntheticTeam(org, "Equipe Intel", gestor.id);
    await assignUserToTeam(vendedor.id, equipe);

    mista = await conta("Conta Mista");
    semNegocio = await conta("Conta Sem Negocio");
    const stage = await createSyntheticPipelineStage(org);
    const meu = await createSyntheticOpportunity(org, mista, stage, "Negocio Proprio");
    const alheio = await createSyntheticOpportunity(org, mista, stage, "Negocio Alheio");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: vendedor.id, presales_user_id: preVendas.id, value: "1000" })
      .where("id", "=", meu)
      .execute();
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: outro.id, value: "500000" })
      .where("id", "=", alheio)
      .execute();
    for (const assignee of [vendedor.id, outro.id]) {
      await getMigratorDb()
        .insertInto("tasks")
        .values({
          organization_id: org.id,
          title: "Tarefa vencida",
          status: "aberta",
          company_id: mista,
          assignee_user_id: assignee,
          created_by_user_id: assignee,
          due_at: new Date(Date.now() - 86_400_000).toISOString(),
        })
        .execute();
    }
    // Um item de cada dono por tipo; o marco da última visita é de ontem para entrarem no resumo.
    const agora = new Date().toISOString();
    for (const [dono, nome] of [
      [vendedor, "Vendedor"],
      [preVendas, "PreVendas"],
      [outro, "Alheio"],
    ] as const) {
      await getMigratorDb()
        .insertInto("communications")
        .values({
          organization_id: org.id,
          contact_name: `Contato ${nome}`,
          company_id: mista,
          assignee_user_id: dono.id,
          created_by_user_id: dono.id,
          last_message_at: agora,
          last_message_preview: `Trecho ${nome}`,
        })
        .execute();
      await getMigratorDb()
        .insertInto("meetings")
        .values({
          organization_id: org.id,
          title: `Reuniao ${nome}`,
          company_id: mista,
          scheduled_at: agora,
          created_by_user_id: dono.id,
        })
        .execute();
      await getMigratorDb()
        .insertInto("documents")
        .values({
          organization_id: org.id,
          company_id: mista,
          file_name: `arquivo-${nome}.pdf`,
          storage_key: `teste/${org.id}/${nome}.pdf`,
          declared_mime_type: "application/pdf",
          size_bytes: 10,
          uploaded_by_user_id: dono.id,
        })
        .execute();
    }
    for (const [dono, name] of [
      [vendedor, "Pessoa Propria"],
      [outro, "Pessoa de Outro"],
    ] as const) {
      const person = await getMigratorDb()
        .insertInto("people")
        .values({
          organization_id: org.id,
          name,
          owner_user_id: dono.id,
          stance: "opositor",
          decision_role: "decisor",
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await getMigratorDb()
        .insertInto("company_people")
        .values({ organization_id: org.id, company_id: mista, person_id: person.id })
        .execute();
    }
    for (const user of [vendedor, preVendas, gestor, admin]) {
      await getMigratorDb()
        .insertInto("account_visits")
        .values({
          organization_id: org.id,
          user_id: user.id,
          company_id: mista,
          last_viewed_at: new Date(Date.now() - 86_400_000).toISOString(),
        })
        .execute();
    }

    runId = await analiseEmCache(mista);
    await analiseEmCache(semNegocio);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
        AiRunsModule,
      ],
    })
      .overrideProvider(AccountIntelligenceTemporalClientService)
      .useValue({ startRun: async () => undefined })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    companies = app.get(CompaniesController);
    list = app.get(CompaniesService);
    aiRuns = app.get(AiRunsController);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const painel = (user: SyntheticUser, companyId: string) =>
    companies.getIntelligence(tenantOf(org, user), user.email, companyId);

  /** Quais donos aparecem em cada tipo de novidade: conversa, reunião e documento. */
  const novidades = (entries: { kind: string; label: string }[]) =>
    Object.fromEntries(
      ["comunicacao", "reuniao", "documento"].map((kind) => [
        kind,
        entries
          .filter((e) => e.kind === kind)
          .map((e) => /Vendedor|PreVendas|Alheio/.exec(e.label)?.[0])
          .sort(),
      ]),
    );
  const soDe = (...nomes: string[]) => ({
    comunicacao: nomes,
    reuniao: nomes,
    documento: nomes,
  });

  for (const [papel, quem, dono] of [
    ["vendedor", () => vendedor, "Vendedor"],
    ["pré-vendas", () => preVendas, "PreVendas"],
    ["gestor", () => gestor, "Vendedor"],
  ] as const) {
    it(`${papel}: conversas, reuniões e documentos pela regra de cada módulo`, async () => {
      const result = await painel(quem(), mista);
      expect(novidades(result.facts.digest.entries)).toEqual(soDe(dono));
      expect(result.facts.health.metrics.meetings90d).toBe(1);
    });
  }

  it("administradora: conversas, reuniões e documentos de todos", async () => {
    const result = await painel(admin, mista);
    expect(novidades(result.facts.digest.entries)).toEqual(soDe("Alheio", "PreVendas", "Vendedor"));
    expect(result.facts.health.metrics.meetings90d).toBe(3);
  });

  for (const [papel, quem, tarefasVencidas] of [
    ["vendedor", () => vendedor, 1],
    ["pré-vendas", () => preVendas, 0],
    ["gestor", () => gestor, 1],
  ] as const) {
    it(`${papel}: números e riscos recortados, sem texto nem execução da IA`, async () => {
      const user = quem();
      const tenant = tenantOf(org, user);
      const result = await painel(user, mista);
      expect(result.facts.health.metrics.openOpportunities).toBe(1);
      expect(result.facts.health.metrics.openOpportunitiesValue).toBe(1000);
      expect(result.facts.health.metrics.overdueTasks).toBe(tarefasVencidas);
      expect(JSON.stringify(result)).not.toContain("Alheio");
      expect(result.generated).toBeNull();
      expect(result.run).toBeNull();
      expect(result.aiUnavailableReason).toContain("não está disponível para o seu perfil");
      await expect(companies.getIntelligenceRun(tenant, user.email, mista, runId)).rejects.toThrow(
        "não está disponível",
      );
      const rows = await list.list(tenant, undefined, {}, user.email);
      const row = rows.find((r) => r.id === mista);
      if (row) expect(row.sowPercent).toBeNull();
      const filtered = await list.list(tenant, undefined, { sowMin: 1 }, user.email);
      expect(filtered.map((r) => r.id)).not.toContain(mista);
    });
  }

  for (const [papel, quem, veAlheia] of [
    ["vendedor", () => vendedor, false],
    ["pré-vendas", () => preVendas, true],
    ["gestor", () => gestor, true],
    ["administradora", () => admin, true],
  ] as const) {
    it(`${papel}: nome de contato nas novidades e nos riscos segue o módulo Pessoas`, async () => {
      const { digest, risks } = (await painel(quem(), mista)).facts;
      for (const texto of [
        JSON.stringify(digest.entries.filter((e) => e.kind === "contato_novo")),
        JSON.stringify(risks.filter((r) => r.entity === "person")),
      ]) {
        expect(texto).toContain("Pessoa Propria");
        expect(texto.includes("Pessoa de Outro")).toBe(veAlheia);
      }
    });
  }

  it("vendedor: pedir geração ou fazer pergunta é recusado", async () => {
    const tenant = tenantOf(org, vendedor);
    await expect(companies.generateIntelligence(tenant, vendedor.email, mista)).rejects.toThrow(
      "não está disponível",
    );
    await expect(
      companies.askIntelligence(tenant, vendedor.email, mista, { question: "quanto vale?" }),
    ).rejects.toThrow("não está disponível");
  });

  it("gestor: o trace de execuções sai sem o texto", async () => {
    const runs = await aiRuns.list(
      tenantOf(org, gestor),
      gestor.email,
      undefined,
      "company",
      mista,
    );
    expect(runs.length).toBeGreaterThan(0);
    expect(JSON.stringify(runs)).not.toContain("Alheio");
  });

  it("administradora: tudo como antes", async () => {
    const tenant = tenantOf(org, admin);
    const result = await painel(admin, mista);
    expect(result.facts.health.metrics.openOpportunitiesValue).toBe(501000);
    expect(result.facts.health.metrics.overdueTasks).toBe(2);
    expect(JSON.stringify(result.generated)).toContain("Alheio");
    const rows = await list.list(tenant, undefined, {}, admin.email);
    expect(Number(rows.find((r) => r.id === mista)?.sowPercent)).toBe(40);
    // Depois da lista: consultar a execução a consolida por cima da estimativa gravada no teste.
    const run = await companies.getIntelligenceRun(tenant, admin.email, mista, runId);
    expect(JSON.stringify(run)).toContain("Alheio");
  });

  it("conta sem negócio: vendedor continua recebendo a análise", async () => {
    const result = await painel(vendedor, semNegocio);
    expect(result.generated).not.toBeNull();
  });

  it("tarefa com prazo de hoje não conta como vencida, e o recorte por pessoa continua", async () => {
    const dia = (deslocamento: number) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
        new Date(Date.now() + deslocamento * 86_400_000),
      );
    const outro = await createSyntheticUser(org, "outro-fuso@teste.cmcrm", "member");
    for (const [dono, prazo] of [
      [vendedor.id, dia(0)],
      [vendedor.id, dia(-1)],
      [outro.id, dia(-1)],
    ] as const) {
      await getMigratorDb()
        .insertInto("tasks")
        .values({
          organization_id: org.id,
          title: "Prazo só com data",
          status: "aberta",
          company_id: semNegocio,
          assignee_user_id: dono,
          created_by_user_id: dono,
          due_at: `${prazo}T12:00:00.000-03:00`,
        })
        .execute();
    }
    const doVendedor = await painel(vendedor, semNegocio);
    expect(doVendedor.facts.health.metrics.overdueTasks).toBe(1);
    const daAdministradora = await painel(admin, semNegocio);
    expect(daAdministradora.facts.health.metrics.overdueTasks).toBe(2);
  });
});
