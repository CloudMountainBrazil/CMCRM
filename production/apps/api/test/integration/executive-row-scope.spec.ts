import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { ActivitiesModule } from "../../src/modules/activities/activities.module.js";
import { ActivitiesService } from "../../src/modules/activities/activities.service.js";
import { AccountObjectionsModule } from "../../src/modules/account-objections/account-objections.module.js";
import { AccountObjectionsService } from "../../src/modules/account-objections/account-objections.service.js";
import { AiAnalysisModule } from "../../src/modules/ai-analysis/ai-analysis.module.js";
import { AiAnalysisService } from "../../src/modules/ai-analysis/ai-analysis.service.js";
import { ReportDefinitionsModule } from "../../src/modules/report-definitions/report-definitions.module.js";
import { ReportDefinitionsService } from "../../src/modules/report-definitions/report-definitions.service.js";
import { ApprovalsModule } from "../../src/modules/approvals/approvals.module.js";
import { ApprovalsService } from "../../src/modules/approvals/approvals.service.js";
import { CommunicationsModule } from "../../src/modules/communications/communications.module.js";
import { CommunicationsService } from "../../src/modules/communications/communications.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { DedupService } from "../../src/modules/dedup/dedup.service.js";
import { DocumentsModule } from "../../src/modules/documents/documents.module.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import { LeadsModule } from "../../src/modules/leads/leads.module.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { MeetingsModule } from "../../src/modules/meetings/meetings.module.js";
import { MeetingsService } from "../../src/modules/meetings/meetings.service.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { PeopleModule } from "../../src/modules/people/people.module.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { ProposalsModule } from "../../src/modules/proposals/proposals.module.js";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";
import { SearchModule } from "../../src/modules/search/search.module.js";
import { SearchService } from "../../src/modules/search/search.service.js";
import { TodayModule } from "../../src/modules/today/today.module.js";
import { TodayOverviewService } from "../../src/modules/today/today-overview.service.js";
import { TasksModule } from "../../src/modules/tasks/tasks.module.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticTask,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-B (dono, 06/12/2026) — escopo de LINHAS por perfil. O Executivo Comercial e o Visualizador
 * veem e editam só os PRÓPRIOS registros, inclusive empresas e pessoas; fora do escopo é 404, igual
 * ao inexistente. Gestor, Diretor, Pré-vendas e org_admin NÃO mudam. Teste cruzado nos dois
 * sentidos (Exec A × Exec B), por entidade e por operação.
 */
const TOKEN = "Qwertyuiop";

interface Rows {
  company: string;
  person: string;
  opportunity: string;
  lead: string;
  task: string;
  activity: string;
  meeting: string;
  communication: string;
  document: string;
  proposal: string;
}
type Seen = { [K in keyof Rows]: string[] } & {
  searchCompany: string[];
  searchPerson: string[];
  searchOpportunity: string[];
  searchLead: string[];
};

describe("CRM-B: executivo e visualizador veem e editam só o próprio", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let execA: SyntheticUser;
  let execB: SyntheticUser;
  let visA: SyntheticUser;
  let gestor: SyntheticUser;
  let preVendas: SyntheticUser;
  let diretor: SyntheticUser;
  let admin: SyntheticUser;
  const rows = new Map<string, Rows>();

  let opportunities: OpportunitiesService;
  let leads: LeadsService;
  let tasks: TasksService;
  let activities: ActivitiesService;
  let meetings: MeetingsService;
  let communications: CommunicationsService;
  let documents: DocumentsService;
  let proposals: ProposalsService;
  let companies: CompaniesService;
  let people: PeopleService;
  let search: SearchService;
  let dedup: DedupService;
  let approvals: ApprovalsService;
  let todayOverview: TodayOverviewService;
  let aiAnalysis: AiAnalysisService;
  let reportDefinitions: ReportDefinitionsService;
  let objections: AccountObjectionsService;

  async function member(email: string, slug: string): Promise<SyntheticUser> {
    const user = await createSyntheticUser(org, email, "member");
    await assignProfileBySlug(org, user.id, slug);
    return user;
  }

  async function seedRows(owner: SyntheticUser, tag: string): Promise<Rows> {
    const db = getMigratorDb();
    const company = await createSyntheticCompany(org, `Empresa ${tag} ${TOKEN}`);
    await db
      .updateTable("companies")
      .set({ owner_user_id: owner.id })
      .where("id", "=", company)
      .execute();
    const person = await createSyntheticPerson(org, `Pessoa ${tag} ${TOKEN}`);
    await db
      .updateTable("people")
      .set({ owner_user_id: owner.id })
      .where("id", "=", person)
      .execute();
    const stage = await createSyntheticPipelineStage(org);
    const opportunity = await createSyntheticOpportunity(
      org,
      company,
      stage,
      `Oportunidade ${TOKEN} ${tag}`,
    );
    await db
      .updateTable("opportunities")
      .set({ owner_user_id: owner.id })
      .where("id", "=", opportunity)
      .execute();
    const proposal = await createSyntheticProposal(
      org,
      opportunity,
      [{ description: "Item", unitPrice: 100, discountPercent: 0 }],
      owner.id,
    );
    const lead = await db
      .insertInto("leads")
      .values({
        organization_id: org.id,
        contact_name: `Lead ${TOKEN} ${tag}`,
        channel_handle: `${tag}@lead.test`,
        owner_user_id: owner.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const task = await createSyntheticTask(org, {
      title: `Tarefa ${tag}`,
      companyId: company,
      assigneeUserId: owner.id,
      createdByUserId: owner.id,
    });
    const activity = await db
      .insertInto("activities")
      .values({
        organization_id: org.id,
        kind: "nota",
        subject: `Atividade ${tag}`,
        company_id: company,
        created_by_user_id: owner.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const meeting = await db
      .insertInto("meetings")
      .values({
        organization_id: org.id,
        title: `Reunião ${tag}`,
        company_id: company,
        scheduled_at: new Date().toISOString(),
        created_by_user_id: owner.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const communication = await db
      .insertInto("communications")
      .values({
        organization_id: org.id,
        contact_name: `Contato ${tag}`,
        company_id: company,
        assignee_user_id: owner.id,
        created_by_user_id: owner.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const document = await db
      .insertInto("documents")
      .values({
        organization_id: org.id,
        company_id: company,
        file_name: `doc-${tag}.pdf`,
        storage_key: `teste/${org.id}/${tag}.pdf`,
        declared_mime_type: "application/pdf",
        size_bytes: 10,
        uploaded_by_user_id: owner.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return {
      company,
      person,
      opportunity,
      lead: lead.id,
      task,
      activity: activity.id,
      meeting: meeting.id,
      communication: communication.id,
      document: document.id,
      proposal: proposal.id,
    };
  }

  async function seen(viewer: SyntheticUser): Promise<Seen> {
    const ctx = tenantOf(org, viewer);
    const ids = (list: Array<{ id: string }>) => list.map((r) => r.id);
    const found = await search.search(ctx, viewer.email, TOKEN, 10);
    const byType = (type: string) => found.filter((r) => r.type === type).map((r) => r.id);
    return {
      company: ids(await companies.list(ctx, TOKEN, undefined, viewer.email)),
      person: ids(
        await people.list(ctx, TOKEN, undefined, false, undefined, undefined, viewer.email),
      ),
      opportunity: ids(await opportunities.list(ctx, viewer.email)),
      lead: ids(await leads.list(ctx, viewer.email)),
      task: ids(await tasks.list(ctx, viewer.email, {})),
      activity: ids(await activities.list(ctx, viewer.email, {})),
      meeting: ids(await meetings.list(ctx, viewer.email, {})),
      communication: ids(await communications.list(ctx, viewer.email, {})),
      document: ids(await documents.list(ctx, viewer.email, {})),
      proposal: ids(await proposals.listByOpportunity(ctx, viewer.email)),
      searchCompany: byType("company"),
      searchPerson: byType("person"),
      searchOpportunity: byType("opportunity"),
      searchLead: byType("lead"),
    };
  }

  /** Linhas semeadas que `result` devolve, por entidade, comparadas às dos `owners` (uma só comparação). */
  function expectOnly(result: Seen, owners: string[], skip: Array<keyof Rows> = []): void {
    const all = [...rows.values()];
    const actual: Record<string, string[]> = {};
    const expected: Record<string, string[]> = {};
    const check = (label: string, list: string[], pick: (r: Rows) => string) => {
      const known = all.map(pick);
      actual[label] = list.filter((id) => known.includes(id)).sort();
      expected[label] = owners.map((o) => pick(rows.get(o)!)).sort();
    };
    for (const key of Object.keys(all[0]!) as Array<keyof Rows>) {
      if (skip.includes(key)) continue;
      check(key, result[key], (r) => r[key]);
    }
    check("busca: empresa", result.searchCompany, (r) => r.company);
    check("busca: pessoa", result.searchPerson, (r) => r.person);
    check("busca: oportunidade", result.searchOpportunity, (r) => r.opportunity);
    check("busca: lead", result.searchLead, (r) => r.lead);
    const resumo = (o: Record<string, string[]>) =>
      Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.length]));
    expect(resumo(actual), "linhas vistas por entidade").toEqual(resumo(expected));
    expect(actual).toEqual(expected);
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

  /** Abre a linha de `owner` como `viewer` em TODA entidade com `findById`; devolve o que respondeu 404. */
  async function notFoundMap(
    viewer: SyntheticUser,
    owner: SyntheticUser,
  ): Promise<Record<string, boolean>> {
    const r = rows.get(owner.id)!;
    const ctx = tenantOf(org, viewer);
    return {
      company: await is404(() => companies.findById(ctx, r.company, viewer.email)),
      person: await is404(() => people.findById(ctx, r.person, viewer.email)),
      opportunity: await is404(() => opportunities.findById(ctx, viewer.email, r.opportunity)),
      lead: await is404(() => leads.findById(ctx, viewer.email, r.lead)),
      task: await is404(() => tasks.findById(ctx, viewer.email, r.task)),
      activity: await is404(() => activities.findById(ctx, viewer.email, r.activity)),
      meeting: await is404(() => meetings.findById(ctx, viewer.email, r.meeting)),
      communication: await is404(() => communications.findById(ctx, viewer.email, r.communication)),
      document: await is404(() => documents.findById(ctx, viewer.email, r.document)),
      proposal: await is404(() => proposals.findById(ctx, viewer.email, r.proposal)),
    };
  }

  /** PATCH da linha de `owner` como `viewer`: `true` por entidade quando respondeu 404. */
  async function writeNotFoundMap(
    viewer: SyntheticUser,
    owner: SyntheticUser,
  ): Promise<Record<string, boolean>> {
    const r = rows.get(owner.id)!;
    const ctx = tenantOf(org, viewer);
    return {
      company: await is404(() =>
        companies.update(ctx, r.company, { name: "alterada" }, viewer.email),
      ),
      person: await is404(() => people.update(ctx, r.person, { name: "alterada" }, viewer.email)),
      opportunity: await is404(() =>
        opportunities.update(ctx, viewer.email, r.opportunity, { name: "alterada" }),
      ),
      lead: await is404(() => leads.update(ctx, viewer.email, r.lead, { contactName: "alterado" })),
      task: await is404(() => tasks.update(ctx, viewer.email, r.task, { title: "alterada" })),
      meeting: await is404(() =>
        meetings.update(ctx, viewer.email, r.meeting, { title: "alterada" }),
      ),
      activity: await is404(() =>
        activities.update(ctx, viewer.email, r.activity, { subject: "alterada" }),
      ),
      communication: await is404(() =>
        communications.update(ctx, viewer.email, r.communication, { contactName: "alterado" }),
      ),
      document: await is404(() =>
        documents.update(ctx, viewer.email, r.document, { archived: true }),
      ),
    };
  }

  const ALL_404 = {
    company: true,
    person: true,
    opportunity: true,
    lead: true,
    task: true,
    activity: true,
    meeting: true,
    communication: true,
    document: true,
    proposal: true,
  };
  const NONE_404 = Object.fromEntries(Object.keys(ALL_404).map((k) => [k, false]));

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-b-row-scope");
    execA = await member("exec-a@teste.cmcrm", "executivo-comercial");
    execB = await member("exec-b@teste.cmcrm", "executivo-comercial");
    visA = await member("vis-a@teste.cmcrm", "visualizador");
    gestor = await member("gestor@teste.cmcrm", "gestor-comercial");
    preVendas = await member("pre@teste.cmcrm", "pre-vendas");
    diretor = await member("diretor@teste.cmcrm", "diretor-comercial");
    admin = await createSyntheticUser(org, "admin@teste.cmcrm", "org_admin");
    const equipe = await createSyntheticTeam(org, "Equipe CRM-B", gestor.id);
    await assignUserToTeam(execA.id, equipe);

    rows.set(execA.id, await seedRows(execA, "execA"));
    rows.set(execB.id, await seedRows(execB, "execB"));
    rows.set(visA.id, await seedRows(visA, "visA"));

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
        PeopleModule,
        OpportunitiesModule,
        LeadsModule,
        TasksModule,
        ActivitiesModule,
        MeetingsModule,
        CommunicationsModule,
        DocumentsModule,
        ProposalsModule,
        ApprovalsModule,
        TodayModule,
        SearchModule,
        AiAnalysisModule,
        ReportDefinitionsModule,
        AccountObjectionsModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    opportunities = app.get(OpportunitiesService);
    leads = app.get(LeadsService);
    tasks = app.get(TasksService);
    activities = app.get(ActivitiesService);
    meetings = app.get(MeetingsService);
    communications = app.get(CommunicationsService);
    documents = app.get(DocumentsService);
    proposals = app.get(ProposalsService);
    companies = app.get(CompaniesService);
    people = app.get(PeopleService);
    search = app.get(SearchService);
    dedup = app.get(DedupService);
    approvals = app.get(ApprovalsService);
    todayOverview = app.get(TodayOverviewService);
    aiAnalysis = app.get(AiAnalysisService);
    reportDefinitions = app.get(ReportDefinitionsService);
    objections = app.get(AccountObjectionsService);
  }, 90000);

  afterAll(async () => {
    await app?.close();
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  describe("leitura (lista, busca) — só o próprio", () => {
    it("Executivo A lista e busca só o que é dele, em toda entidade", async () => {
      expectOnly(await seen(execA), [execA.id]);
    });

    it("Executivo B lista e busca só o que é dele (sentido inverso)", async () => {
      expectOnly(await seen(execB), [execB.id]);
    });

    it("Visualizador lista e busca só o que é dele", async () => {
      expectOnly(await seen(visA), [visA.id]);
    });
  });

  describe("busca ?q= de empresas e pessoas — termo que casa NOS DOIS LADOS do OR (SEGINFO)", () => {
    // O OR é (texto completo OU trigrama). Caso 1: TOKEN, palavra inteira, casa nos dois lados.
    // Caso 2: o nome do dono com UM erro de digitação, que o texto completo não casa (AND de
    // palavras) e só o trigrama pega — o ramo mais largo do OR. Em ambos o filtro de dono vale.
    const idsDe = (list: Array<{ id: string }>) => list.map((r) => r.id);
    const buscar = async (viewer: SyntheticUser, empresa: string, pessoa: string) => ({
      empresas: idsDe(
        await companies.list(tenantOf(org, viewer), empresa, undefined, viewer.email),
      ),
      pessoas: idsDe(
        await people.list(
          tenantOf(org, viewer),
          pessoa,
          undefined,
          false,
          undefined,
          undefined,
          viewer.email,
        ),
      ),
    });
    const casos: Array<{
      nome: string;
      empresa: (t: string) => string;
      pessoa: (t: string) => string;
    }> = [
      { nome: "palavra inteira (texto e trigrama)", empresa: () => TOKEN, pessoa: () => TOKEN },
      {
        nome: "nome com erro de digitação (só trigrama)",
        empresa: (tag) => `Empresa ${tag} Qwertyuiap`,
        pessoa: (tag) => `Pessoa ${tag} Qwertyuiap`,
      },
    ];

    it.each(casos)("$nome: o Executivo B nunca vê o registro do Executivo A", async (caso) => {
      const a = rows.get(execA.id)!;
      const b = rows.get(execB.id)!;
      const doA = await buscar(execA, caso.empresa("execA"), caso.pessoa("execA"));
      const doB = await buscar(execB, caso.empresa("execA"), caso.pessoa("execA"));
      expect(doA.empresas).toContain(a.company); // controle: o termo acha o registro do dono
      expect(doA.pessoas).toContain(a.person);
      expect(doB.empresas).not.toContain(a.company);
      expect(doB.pessoas).not.toContain(a.person);

      // Sentido inverso: o termo de B, buscado por A.
      const bDoB = await buscar(execB, caso.empresa("execB"), caso.pessoa("execB"));
      const bDoA = await buscar(execA, caso.empresa("execB"), caso.pessoa("execB"));
      expect(bDoB.empresas).toContain(b.company);
      expect(bDoB.pessoas).toContain(b.person);
      expect(bDoA.empresas).not.toContain(b.company);
      expect(bDoA.pessoas).not.toContain(b.person);
    });
  });

  describe("detalhe (findById) — fora do escopo é 404, nos dois sentidos", () => {
    it("Executivo A não abre nada do Executivo B", async () => {
      expect(await notFoundMap(execA, execB)).toEqual(ALL_404);
    });
    it("Executivo B não abre nada do Executivo A", async () => {
      expect(await notFoundMap(execB, execA)).toEqual(ALL_404);
    });
    it("Executivo A não abre nada do Visualizador, nem o Visualizador o do Executivo", async () => {
      expect(await notFoundMap(execA, visA)).toEqual(ALL_404);
      expect(await notFoundMap(visA, execA)).toEqual(ALL_404);
    });
    it("cada um abre o PRÓPRIO registro (controle)", async () => {
      expect(await notFoundMap(execA, execA)).toEqual(NONE_404);
      expect(await notFoundMap(visA, visA)).toEqual(NONE_404);
    });
  });

  describe("escrita (PATCH) — A-NEW-03: só no que é seu", () => {
    it("Executivo A não altera nada do Executivo B (404 em toda entidade)", async () => {
      const result = await writeNotFoundMap(execA, execB);
      expect(result).toEqual(Object.fromEntries(Object.keys(result).map((k) => [k, true])));
    });
    it("Executivo B não altera nada do Executivo A (sentido inverso)", async () => {
      const result = await writeNotFoundMap(execB, execA);
      expect(result).toEqual(Object.fromEntries(Object.keys(result).map((k) => [k, true])));
    });
    it("a linha de B continua intacta depois das tentativas de A", async () => {
      const r = rows.get(execB.id)!;
      const ctx = tenantOf(org, execB);
      expect((await opportunities.findById(ctx, execB.email, r.opportunity)).name).toBe(
        `Oportunidade ${TOKEN} execB`,
      );
      expect((await companies.findById(ctx, r.company, execB.email)).name).toBe(
        `Empresa execB ${TOKEN}`,
      );
      expect((await tasks.findById(ctx, execB.email, r.task)).title).toBe("Tarefa execB");
    });
    it("no PRÓPRIO registro a escrita segue funcionando (200)", async () => {
      const r = rows.get(execA.id)!;
      const ctx = tenantOf(org, execA);
      expect(
        (
          await opportunities.update(ctx, execA.email, r.opportunity, {
            name: `Oportunidade ${TOKEN} execA`,
          })
        ).id,
      ).toBe(r.opportunity);
      expect((await tasks.update(ctx, execA.email, r.task, { title: "Tarefa execA" })).id).toBe(
        r.task,
      );
      expect(
        (await leads.update(ctx, execA.email, r.lead, { contactName: `Lead ${TOKEN} execA` })).id,
      ).toBe(r.lead);
      expect(
        (await companies.update(ctx, r.company, { name: `Empresa execA ${TOKEN}` }, execA.email))
          .id,
      ).toBe(r.company);
      expect(
        (await people.update(ctx, r.person, { name: `Pessoa execA ${TOKEN}` }, execA.email)).id,
      ).toBe(r.person);
    });
  });

  describe("perfis que NÃO mudam", () => {
    it("diretor e org_admin continuam vendo a organização inteira", async () => {
      expectOnly(await seen(diretor), [execA.id, execB.id, visA.id]);
      expectOnly(await seen(admin), [execA.id, execB.id, visA.id]);
    });
    it("gestor vê as oportunidades/leads/tarefas da equipe (Executivo A) e todas as empresas e pessoas", async () => {
      const result = await seen(gestor);
      expect(result.opportunity).toContain(rows.get(execA.id)!.opportunity);
      expect(result.opportunity).not.toContain(rows.get(execB.id)!.opportunity);
      for (const owner of [execA, execB, visA]) {
        expect(result.company).toContain(rows.get(owner.id)!.company);
        expect(result.person).toContain(rows.get(owner.id)!.person);
      }
    });
    it("pré-vendas segue sem recorte em empresas e pessoas", async () => {
      const result = await seen(preVendas);
      for (const owner of [execA, execB, visA]) {
        expect(result.company).toContain(rows.get(owner.id)!.company);
        expect(result.person).toContain(rows.get(owner.id)!.person);
      }
    });
    it("viewerHasScopeRestriction e describeScope concordam: executivo e visualizador são restritos", async () => {
      for (const restrito of [execA, visA]) {
        expect(await tasks.describeScope(tenantOf(org, restrito), restrito.email)).toBe("carteira");
        expect(
          await opportunities.viewerHasScopeRestriction(tenantOf(org, restrito), restrito.email),
        ).toBe(true);
      }
      for (const amplo of [diretor, admin]) {
        expect(await tasks.describeScope(tenantOf(org, amplo), amplo.email)).toBe("organizacao");
      }
    });
  });

  describe("A-NEW-01: criador vira dono", () => {
    it("oportunidade sem responsável: dono = quem criou; responsável explícito vence; o criador a enxerga", async () => {
      const company = rows.get(execA.id)!.company;
      const ctx = tenantOf(org, execA);
      const semDono = await opportunities.create(ctx, execA.email, {
        name: `Criada ${TOKEN} sem dono`,
        companyId: company,
      });
      expect(semDono.ownerUserId).toBe(execA.id);
      expect((await opportunities.findById(ctx, execA.email, semDono.id)).id).toBe(semDono.id);
      const comDono = await opportunities.create(ctx, execA.email, {
        name: `Criada ${TOKEN} com dono`,
        companyId: company,
        ownerUserId: execB.id,
      });
      expect(comDono.ownerUserId).toBe(execB.id);
    });
    it("empresa e pessoa criadas pelo executivo sem responsável nascem dele e aparecem na lista dele", async () => {
      const ctx = tenantOf(org, execA);
      const company = await companies.create(ctx, execA.email, { name: `Nova ${TOKEN} empresa` });
      expect(company.ownerUserId).toBe(execA.id);
      const person = await people.create(ctx, { name: `Nova ${TOKEN} pessoa` }, execA.email);
      const listed = await people.list(
        ctx,
        TOKEN,
        undefined,
        false,
        undefined,
        undefined,
        execA.email,
      );
      expect(listed.map((p) => p.id)).toContain(person.id);
    });
    it("oportunidade sem dono segue adotável pela fila por executivo (continua permitido)", async () => {
      const company = rows.get(execB.id)!.company;
      const orfa = await createSyntheticOpportunity(
        org,
        company,
        await createSyntheticPipelineStage(org),
        `Órfã ${TOKEN}`,
      );
      const adotada = await opportunities.assignOwner(
        tenantOf(org, execA),
        execA.email,
        orfa,
        execA.id,
      );
      expect(adotada.ownerUserId).toBe(execA.id);
    });
  });

  describe("deduplicação e conta sem dono", () => {
    it("candidatos de duplicata do Executivo A só trazem registros dele; o preview de B é 404", async () => {
      const ctx = tenantOf(org, execA);
      await createSyntheticCompany(org, `Duplicada ${TOKEN} X`).then((id) =>
        getMigratorDb()
          .updateTable("companies")
          .set({ owner_user_id: execA.id })
          .where("id", "=", id)
          .execute(),
      );
      await createSyntheticCompany(org, `Duplicada ${TOKEN} X`).then((id) =>
        getMigratorDb()
          .updateTable("companies")
          .set({ owner_user_id: execB.id })
          .where("id", "=", id)
          .execute(),
      );
      const candidatos = await dedup.companyDedupCandidates(ctx, execA.email);
      for (const par of candidatos) {
        expect(par.a["owner_user_id"]).toBe(execA.id);
        expect(par.b["owner_user_id"]).toBe(execA.id);
      }
      await expect(
        dedup.mergePreview(
          ctx,
          "companies",
          rows.get(execA.id)!.company,
          rows.get(execB.id)!.company,
          execA.email,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
    it("fila de contas sem dono: o executivo adota uma conta sem responsável (segue permitido)", async () => {
      const id = await createSyntheticCompany(org, `Sem dono ${TOKEN}`);
      const ctx = tenantOf(org, execA);
      const fila = await companies.list(ctx, undefined, { semDono: true }, execA.email);
      expect(fila.map((c) => c.id)).toContain(id);
      const adotada = await companies.assignUnowned(ctx, execA.email, id, execA.id);
      expect(adotada.ownerUserId).toBe(execA.id);
    });
  });

  describe("N-CRM-B03: gestor direto enxerga a aprovação da equipe mesmo com oportunidade sem dono", () => {
    it("aprovação de proposta criada por vendedor da equipe, em oportunidade sem dono", async () => {
      const db = getMigratorDb();
      const company = await createSyntheticCompany(org, `Aprov ${TOKEN}`);
      const opportunity = await createSyntheticOpportunity(
        org,
        company,
        await createSyntheticPipelineStage(org),
        `Sem dono aprovação ${TOKEN}`,
      );
      const proposal = await createSyntheticProposal(
        org,
        opportunity,
        [{ description: "Item", unitPrice: 1000, discountPercent: 20 }],
        execA.id,
      );
      const approval = await db
        .insertInto("approvals")
        .values({
          organization_id: org.id,
          category: "comerciais",
          subject: "Desconto acima do limite",
          requested_by_user_id: execA.id,
          related_proposal_id: proposal.id,
          related_opportunity_id: null,
          related_lead_id: null,
          related_company_id: null,
          evidence: null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const ctx = tenantOf(org, gestor);
      expect((await approvals.findById(ctx, gestor.email, approval.id)).id).toBe(approval.id);
      expect((await approvals.list(ctx, gestor.email)).map((a) => a.id)).toContain(approval.id);
      // Quem não é gestor do solicitante continua sem ver (Executivo B).
      await expect(
        approvals.findById(tenantOf(org, execB), execB.email, approval.id),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // A fila de aprovações resolve o escopo em lote (`visibleIds`): tem de dar o mesmo que o
  // `findById`, id a id, para todo perfil — inclusive ids inexistentes.
  describe("visibleIds (lote) = findById (um a um)", () => {
    it("oportunidade, lead, proposta e empresa, em todos os perfis", async () => {
      const all = [...rows.values()];
      const ghost = "00000000-0000-4000-8000-000000000000";
      for (const viewer of [execA, execB, visA, gestor, preVendas, diretor, admin]) {
        const ctx = tenantOf(org, viewer);
        const cases = [
          {
            ids: all.map((r) => r.opportunity),
            batch: (ids: string[]) => opportunities.visibleIds(ctx, viewer.email, ids),
            one: (id: string) => opportunities.findById(ctx, viewer.email, id),
          },
          {
            ids: all.map((r) => r.lead),
            batch: (ids: string[]) => leads.visibleIds(ctx, viewer.email, ids),
            one: (id: string) => leads.findById(ctx, viewer.email, id),
          },
          {
            ids: all.map((r) => r.proposal),
            batch: (ids: string[]) => proposals.visibleIds(ctx, viewer.email, ids),
            one: (id: string) => proposals.findById(ctx, viewer.email, id),
          },
          {
            ids: all.map((r) => r.company),
            batch: (ids: string[]) => companies.visibleIds(ctx, viewer.email, ids),
            one: (id: string) => companies.findById(ctx, id, viewer.email),
          },
        ];
        for (const { ids, batch, one } of cases) {
          const expected: string[] = [];
          for (const id of [...ids, ghost]) {
            if (!(await is404(() => one(id)))) expected.push(id);
          }
          expect([...(await batch([...ids, ghost]))].sort()).toEqual(expected.sort());
        }
      }
    });
  });

  // O Meu Dia roda numa transação só: tem de dar o mesmo que uma transação por chamada.
  describe("overview numa transação = uma por chamada", () => {
    it("igual em todos os perfis, e um por vez sem misturar contexto", async () => {
      const semRelogio = (dto: unknown) =>
        JSON.parse(
          JSON.stringify(dto, (chave, valor) => (chave === "generatedAt" ? undefined : valor)),
        ) as { blockErrors: object };
      for (const viewer of [execA, execB, visA, gestor, preVendas, diretor, admin]) {
        const ctx = tenantOf(org, viewer);
        const antes = semRelogio(await todayOverview.montarOverview(ctx, viewer.email));
        const depois = semRelogio(await todayOverview.getOverview(ctx, viewer.email));
        expect(antes.blockErrors).toEqual({});
        expect(depois).toEqual(antes);
      }
    });
  });

  /**
   * CRM-B2 — resíduos do CRM-B: exclusão de análise salva/relatório alheio e vínculo (tarefa,
   * reunião, documento) com empresa/pessoa/oportunidade de outro dono.
   */
  describe("CRM-B2: exclusão alheia e vínculo fora do escopo", () => {
    async function seedSaved(owner: SyntheticUser, tag: string) {
      const db = getMigratorDb();
      const analysis = await db
        .insertInto("ai_saved_analyses")
        .values({
          organization_id: org.id,
          created_by_user_id: owner.id,
          name: `Análise ${tag}`,
          prompt: "p",
          summary: "s",
          blocks: "[]",
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const report = await db
        .insertInto("report_definitions")
        .values({
          organization_id: org.id,
          created_by_user_id: owner.id,
          name: `Relatório ${tag}`,
          metric: "receita",
          chart_type: "bar",
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      return { analysis: analysis.id, report: report.id };
    }

    it("Executivo e Visualizador apagam análise e relatório alheios = 404, e o registro continua", async () => {
      const db = getMigratorDb();
      const alvo = await seedSaved(execB, "alvo-exec");
      for (const viewer of [execA, visA]) {
        const ctx = tenantOf(org, viewer);
        expect(await is404(() => aiAnalysis.removeSaved(ctx, viewer.email, alvo.analysis))).toBe(
          true,
        );
        expect(await is404(() => reportDefinitions.remove(ctx, viewer.email, alvo.report))).toBe(
          true,
        );
      }
      const ghost = "00000000-0000-4000-8000-000000000000";
      expect(
        await is404(() => aiAnalysis.removeSaved(tenantOf(org, execA), execA.email, ghost)),
      ).toBe(true);
      const still = await db
        .selectFrom("ai_saved_analyses")
        .select("id")
        .where("id", "=", alvo.analysis)
        .execute();
      const stillReport = await db
        .selectFrom("report_definitions")
        .select("id")
        .where("id", "=", alvo.report)
        .execute();
      expect(still.length + stillReport.length).toBe(2);
    });

    it("Executivo apaga a PRÓPRIA análise e o PRÓPRIO relatório", async () => {
      const db = getMigratorDb();
      const meu = await seedSaved(execA, "meu");
      const ctx = tenantOf(org, execA);
      await aiAnalysis.removeSaved(ctx, execA.email, meu.analysis);
      await reportDefinitions.remove(ctx, execA.email, meu.report);
      const left = await db
        .selectFrom("ai_saved_analyses")
        .select("id")
        .where("id", "=", meu.analysis)
        .execute();
      expect(left).toHaveLength(0);
    });

    it("perfis que não mudam: admin apaga o alheio; gestor segue recusado (403) como antes", async () => {
      const alvo = await seedSaved(execB, "alvo-perfis");
      await expect(
        aiAnalysis.removeSaved(tenantOf(org, gestor), gestor.email, alvo.analysis),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        reportDefinitions.remove(tenantOf(org, diretor), diretor.email, alvo.report),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await aiAnalysis.removeSaved(tenantOf(org, admin), admin.email, alvo.analysis);
      await reportDefinitions.remove(tenantOf(org, admin), admin.email, alvo.report);
    });

    it("objeção de conta alheia: Executivo não lista nem resolve (404); a própria e o gestor seguem", async () => {
      const db = getMigratorDb();
      const alheia = rows.get(execB.id)!;
      const propria = rows.get(execA.id)!;
      const mk = async (company: string) =>
        (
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
            .returning("id")
            .executeTakeFirstOrThrow()
        ).id;
      const objAlheia = await mk(alheia.company);
      const objPropria = await mk(propria.company);
      const ctx = tenantOf(org, execA);
      expect(await objections.list(ctx, alheia.company, execA.email)).toHaveLength(0);
      expect(
        await is404(() => objections.updateStatus(ctx, objAlheia, "resolvida", execA.email)),
      ).toBe(true);
      expect(
        (await objections.updateStatus(ctx, objPropria, "resolvida", execA.email)).status,
      ).toBe("resolvida");
      const gctx = tenantOf(org, gestor);
      expect(await objections.list(gctx, alheia.company, gestor.email)).toHaveLength(1);
      expect(
        (await objections.updateStatus(gctx, objAlheia, "descartada", gestor.email)).status,
      ).toBe("descartada");
    });

    it("tarefa e reunião com empresa/pessoa/oportunidade ALHEIA são recusadas; com a própria, ok", async () => {
      const alheia = rows.get(execB.id)!;
      const propria = rows.get(execA.id)!;
      for (const viewer of [execA, visA]) {
        const ctx = tenantOf(org, viewer);
        const mine = rows.get(viewer.id)!;
        await expect(
          tasks.create(ctx, viewer.email, { title: "x", companyId: alheia.company }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          tasks.create(ctx, viewer.email, { title: "x", personId: alheia.person }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          tasks.create(ctx, viewer.email, { title: "x", opportunityId: alheia.opportunity }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          tasks.update(ctx, viewer.email, mine.task, { companyId: alheia.company }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          meetings.create(ctx, viewer.email, {
            title: "x",
            scheduledAt: new Date().toISOString(),
            companyId: alheia.company,
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          documents.upload(ctx, viewer.email, {
            fileName: "a.pdf",
            declaredMimeType: "application/pdf",
            data: Buffer.from("x"),
            companyId: alheia.company,
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      const ctx = tenantOf(org, execA);
      const okTask = await tasks.create(ctx, execA.email, {
        title: "própria",
        companyId: propria.company,
        personId: propria.person,
        opportunityId: propria.opportunity,
      });
      expect(okTask.id).toBeTruthy();
      const okMeeting = await meetings.create(ctx, execA.email, {
        title: "própria",
        scheduledAt: new Date().toISOString(),
        companyId: propria.company,
      });
      expect(okMeeting.id).toBeTruthy();
    });

    it("perfis que não mudam: gestor, diretor, pré-vendas e admin vinculam empresa/pessoa de outro dono", async () => {
      const alheia = rows.get(execB.id)!;
      for (const viewer of [gestor, diretor, preVendas, admin]) {
        const created = await tasks.create(tenantOf(org, viewer), viewer.email, {
          title: `vínculo ${viewer.email}`,
          companyId: alheia.company,
          personId: alheia.person,
        });
        expect(created.id).toBeTruthy();
      }
    });
  });
});
