import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { ActivitiesModule } from "../../src/modules/activities/activities.module.js";
import { ActivitiesService } from "../../src/modules/activities/activities.service.js";
import { CommunicationsModule } from "../../src/modules/communications/communications.module.js";
import { CommunicationsService } from "../../src/modules/communications/communications.service.js";
import { DocumentsModule } from "../../src/modules/documents/documents.module.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import { LeadsModule } from "../../src/modules/leads/leads.module.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { MeetingsModule } from "../../src/modules/meetings/meetings.module.js";
import { MeetingsService } from "../../src/modules/meetings/meetings.service.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { ProposalsModule } from "../../src/modules/proposals/proposals.module.js";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";
import { SearchModule } from "../../src/modules/search/search.module.js";
import { SearchService } from "../../src/modules/search/search.service.js";
import { TasksModule } from "../../src/modules/tasks/tasks.module.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticTask,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMIaM F1 (18/11/2026) — `permission_profiles.data_scope`. Perfil NOVO (`own`, o default do
 * banco) e usuário SEM perfil veem só os registros próprios; perfil `legacy` (personalizado
 * antigo), `diretor-comercial` e `org_admin` seguem vendo a organização inteira. Cobre os
 * serviços da API que têm recorte (oportunidades, leads, tarefas, atividades, reuniões,
 * comunicações, documentos, propostas e a busca global). O copiloto tem spec próprio em
 * `infra/temporal/test/copilot-scoped-scope.spec.ts`.
 */
const TOKEN = "Zyxwvutrq";

interface Rows {
  opportunity: string;
  lead: string;
  task: string;
  activity: string;
  meeting: string;
  communication: string;
  document: string;
  proposal: string;
}

interface Seen extends Rows2 {
  searchOpportunity: string[];
  searchLead: string[];
}
type Rows2 = { [K in keyof Rows]: string[] };

describe("data_scope: perfil novo e usuário sem perfil veem só o próprio", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let own: SyntheticUser;
  let semPerfil: SyntheticUser;
  let outro: SyntheticUser;
  let legacy: SyntheticUser;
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
  let search: SearchService;

  async function seedRows(owner: SyntheticUser, tag: string): Promise<Rows> {
    const db = getMigratorDb();
    const companyId = await createSyntheticCompany(org, `Empresa ${tag} ${TOKEN}`);
    const stage = await createSyntheticPipelineStage(org);
    const opportunity = await createSyntheticOpportunity(
      org,
      companyId,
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
      companyId,
      assigneeUserId: owner.id,
      createdByUserId: owner.id,
    });
    const activity = await db
      .insertInto("activities")
      .values({
        organization_id: org.id,
        kind: "nota",
        subject: `Atividade ${tag}`,
        company_id: companyId,
        created_by_user_id: owner.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const meeting = await db
      .insertInto("meetings")
      .values({
        organization_id: org.id,
        title: `Reunião ${tag}`,
        company_id: companyId,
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
        company_id: companyId,
        assignee_user_id: owner.id,
        created_by_user_id: owner.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const document = await db
      .insertInto("documents")
      .values({
        organization_id: org.id,
        company_id: companyId,
        file_name: `doc-${tag}.pdf`,
        storage_key: `teste/${org.id}/${tag}.pdf`,
        declared_mime_type: "application/pdf",
        size_bytes: 10,
        uploaded_by_user_id: owner.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return {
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
    return {
      opportunity: ids(await opportunities.list(ctx, viewer.email)),
      lead: ids(await leads.list(ctx, viewer.email)),
      task: ids(await tasks.list(ctx, viewer.email, {})),
      activity: ids(await activities.list(ctx, viewer.email, {})),
      meeting: ids(await meetings.list(ctx, viewer.email, {})),
      communication: ids(await communications.list(ctx, viewer.email, {})),
      document: ids(await documents.list(ctx, viewer.email, {})),
      proposal: ids(await proposals.listByOpportunity(ctx, viewer.email)),
      searchOpportunity: found.filter((r) => r.type === "opportunity").map((r) => r.id),
      searchLead: found.filter((r) => r.type === "lead").map((r) => r.id),
    };
  }

  /**
   * O que `result` devolve, restrito às linhas semeadas, tem de ser exatamente as dos `owners`.
   * Uma única comparação, para a falha listar TODAS as entidades que vazam, não só a primeira.
   */
  function expectOnly(result: Seen, owners: string[]): void {
    const all = [...rows.values()];
    const wanted = (pick: (r: Rows) => string) => owners.map((o) => pick(rows.get(o)!)).sort();
    const got = (list: string[], pick: (r: Rows) => string) => {
      const known = all.map(pick);
      return list.filter((id) => known.includes(id)).sort();
    };
    const actual: Record<string, string[]> = {};
    const expected: Record<string, string[]> = {};
    for (const key of Object.keys(all[0]!) as Array<keyof Rows>) {
      const pick = (r: Rows) => r[key];
      actual[key] = got(result[key], pick);
      expected[key] = wanted(pick);
    }
    actual["busca: oportunidade"] = got(result.searchOpportunity, (r) => r.opportunity);
    expected["busca: oportunidade"] = wanted((r) => r.opportunity);
    actual["busca: lead"] = got(result.searchLead, (r) => r.lead);
    expected["busca: lead"] = wanted((r) => r.lead);
    // Falha legível: por entidade, quantas linhas vieram contra quantas eram esperadas.
    const resumo = (o: Record<string, string[]>) =>
      Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.length]));
    expect(resumo(actual), "linhas vistas por entidade").toEqual(resumo(expected));
    expect(actual).toEqual(expected);
  }

  async function customProfile(slug: string, dataScope?: "legacy" | "own"): Promise<string> {
    const row = await getMigratorDb()
      .insertInto("permission_profiles")
      .values({
        organization_id: org.id,
        slug,
        name: slug,
        job_role: null,
        capabilities: JSON.stringify(["business.write", "reports.view"]),
        is_system: false,
        ...(dataScope ? { data_scope: dataScope } : {}),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function memberWithProfile(
    email: string,
    profileId: string | null,
  ): Promise<SyntheticUser> {
    const user = await createSyntheticUser(org, email, "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ permission_profile_id: profileId })
      .where("id", "=", user.id)
      .execute();
    return user;
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("cmiam-f1-data-scope");
    // `own`: sem informar data_scope, vale o default do banco.
    own = await memberWithProfile("own@teste.cmcrm", await customProfile("perfil-novo"));
    semPerfil = await memberWithProfile("sem-perfil@teste.cmcrm", null);
    outro = await memberWithProfile("outro@teste.cmcrm", await customProfile("perfil-novo-2"));
    legacy = await memberWithProfile(
      "legacy@teste.cmcrm",
      await customProfile("custom-antigo", "legacy"),
    );
    diretor = await createSyntheticUser(org, "diretor@teste.cmcrm", "member");
    await assignProfileBySlug(org, diretor.id, "diretor-comercial");
    admin = await createSyntheticUser(org, "admin@teste.cmcrm", "org_admin");

    rows.set(own.id, await seedRows(own, "own"));
    rows.set(semPerfil.id, await seedRows(semPerfil, "sem"));
    rows.set(outro.id, await seedRows(outro, "outro"));

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
        LeadsModule,
        TasksModule,
        ActivitiesModule,
        MeetingsModule,
        CommunicationsModule,
        DocumentsModule,
        ProposalsModule,
        SearchModule,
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
    search = app.get(SearchService);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("perfil novo (own, default do banco) vê só os próprios registros", async () => {
    expectOnly(await seen(own), [own.id]);
  });

  it("usuário sem perfil é tratado como own", async () => {
    expectOnly(await seen(semPerfil), [semPerfil.id]);
  });

  it("perfil personalizado legacy vê a organização inteira (controle)", async () => {
    expectOnly(await seen(legacy), [own.id, semPerfil.id, outro.id]);
  });

  it("diretor-comercial vê a organização inteira (controle)", async () => {
    expectOnly(await seen(diretor), [own.id, semPerfil.id, outro.id]);
  });

  it("org_admin vê a organização inteira (controle)", async () => {
    expectOnly(await seen(admin), [own.id, semPerfil.id, outro.id]);
  });

  it("describeScope e viewerHasScopeRestriction concordam com o recorte", async () => {
    for (const restrito of [own, semPerfil]) {
      expect(await tasks.describeScope(tenantOf(org, restrito), restrito.email)).toBe("carteira");
      expect(
        await opportunities.viewerHasScopeRestriction(tenantOf(org, restrito), restrito.email),
      ).toBe(true);
    }
    for (const amplo of [legacy, diretor, admin]) {
      expect(await tasks.describeScope(tenantOf(org, amplo), amplo.email)).toBe("organizacao");
      expect(await opportunities.viewerHasScopeRestriction(tenantOf(org, amplo), amplo.email)).toBe(
        false,
      );
    }
  });
});
