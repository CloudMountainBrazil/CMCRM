import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { BadRequestException, NotFoundException, type ExecutionContext } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { CalendarEventsModule } from "../../src/modules/calendar-events/calendar-events.module.js";
import { CalendarEventsService } from "../../src/modules/calendar-events/calendar-events.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { PipelinesModule } from "../../src/modules/pipelines/pipelines.module.js";
import { PipelinesService } from "../../src/modules/pipelines/pipelines.service.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { SalesTargetsModule } from "../../src/modules/sales-targets/sales-targets.module.js";
import { SalesTargetsService } from "../../src/modules/sales-targets/sales-targets.service.js";
import { StakeholdersModule } from "../../src/modules/stakeholders/stakeholders.module.js";
import { StakeholdersService } from "../../src/modules/stakeholders/stakeholders.service.js";
import { ValueTrailModule } from "../../src/modules/value-trail/value-trail.module.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCalendarEvent,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  linkSyntheticCompanyPerson,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-E, passo 0 (07/12/2026) — fecha o recorte do CRM-B (decisão do dono, 06/12/2026: o Executivo
 * Comercial e o Visualizador veem e editam só os PRÓPRIOS registros).
 *
 * (a)/(a2) Rotas por id que não passavam pelo recorte de linhas: `/companies/:id/enrichment*`
 *     (empresa), `/value-trail/opportunities/:id` e as rotas de PreSales por oportunidade/demanda.
 *     Fora do escopo = 404, nos dois sentidos (A→B e B→A), por HTTP (o defeito estava no controller).
 * (b) Agenda, metas e funis: decididos pelo dono em 07/12/2026 (CRM-V, "Cada um no seu papel").
 *     Aqui ficam as afirmações curtas do Executivo A; a matriz perfil x entidade x operação está
 *     em `crm-v-visibilidade.spec.ts`.
 * (c) Lacunas do B2: stakeholder de pessoa alheia e evento de agenda com oportunidade alheia.
 */
function authByHeader(org: SyntheticOrg) {
  return {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      const userId = req.headers["x-test-viewer-id"] as string;
      const email = req.headers["x-test-viewer-email"] as string;
      req.tenantContext = { organizationId: org.id, userId, actorUserId: userId };
      req.authClaims = { email, sub: userId };
      return true;
    },
  };
}

interface Rows {
  company: string;
  opportunity: string;
  person: string;
  demand: string;
  event: string;
}

describe("CRM-E passo 0: recorte do CRM-B nas rotas por id", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let execA: SyntheticUser;
  let execB: SyntheticUser;
  let visA: SyntheticUser;
  let admin: SyntheticUser;
  const rows = new Map<string, Rows>();
  let calendar: CalendarEventsService;
  let salesTargets: SalesTargetsService;
  let pipelines: PipelinesService;
  let stakeholders: StakeholdersService;

  async function member(email: string, slug: string): Promise<SyntheticUser> {
    const user = await createSyntheticUser(org, email, "member");
    await assignProfileBySlug(org, user.id, slug);
    return user;
  }

  async function seed(owner: SyntheticUser, tag: string): Promise<Rows> {
    const db = getMigratorDb();
    const company = await createSyntheticCompany(org, `Empresa ${tag} passo0`);
    await db
      .updateTable("companies")
      .set({ owner_user_id: owner.id })
      .where("id", "=", company)
      .execute();
    const stage = await createSyntheticPipelineStage(org);
    const opportunity = await createSyntheticOpportunity(
      org,
      company,
      stage,
      `Oportunidade ${tag} passo0`,
    );
    await db
      .updateTable("opportunities")
      .set({ owner_user_id: owner.id })
      .where("id", "=", opportunity)
      .execute();
    const person = await createSyntheticPerson(org, `Pessoa ${tag} passo0`);
    await db
      .updateTable("people")
      .set({ owner_user_id: owner.id })
      .where("id", "=", person)
      .execute();
    const demand = await db
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunity,
        company_id: company,
        demand_ref: `dem-passo0-${tag}`,
        sequence: 1,
        idempotency_key: `idem-passo0-${tag}`,
        sent_by_user_id: owner.id,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "teste" } }),
        sheet: JSON.stringify({}),
      } as never)
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const event = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: `Evento ${tag} passo0`,
    });
    return { company, opportunity, person, demand: demand.id, event };
  }

  const as = (user: SyntheticUser) => ({
    get: (url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set("x-test-viewer-id", user.id)
        .set("x-test-viewer-email", user.email),
    post: (url: string) =>
      request(app.getHttpServer())
        .post(url)
        .set("x-test-viewer-id", user.id)
        .set("x-test-viewer-email", user.email),
    patch: (url: string) =>
      request(app.getHttpServer())
        .patch(url)
        .set("x-test-viewer-id", user.id)
        .set("x-test-viewer-email", user.email),
  });

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-e-passo0");
    execA = await member("exec-a@passo0.test", "executivo-comercial");
    execB = await member("exec-b@passo0.test", "executivo-comercial");
    visA = await member("vis-a@passo0.test", "visualizador");
    admin = await createSyntheticUser(org, "admin@passo0.test", "org_admin");
    rows.set(execA.id, await seed(execA, "execA"));
    rows.set(execB.id, await seed(execB, "execB"));
    rows.set(visA.id, await seed(visA, "visA"));

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
        OpportunitiesModule,
        PresalesModule,
        ValueTrailModule,
        StakeholdersModule,
        CalendarEventsModule,
        SalesTargetsModule,
        PipelinesModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(authByHeader(org))
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    calendar = app.get(CalendarEventsService);
    salesTargets = app.get(SalesTargetsService);
    pipelines = app.get(PipelinesService);
    stakeholders = app.get(StakeholdersService);
  }, 90000);

  afterAll(async () => {
    await app?.close();
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  describe("(a) enriquecimento da empresa: GET/runs/run/field", () => {
    const pairs = (): Array<[string, SyntheticUser, SyntheticUser]> => [
      ["Executivo A → B", execA, execB],
      ["Executivo B → A", execB, execA],
      ["Visualizador → Executivo B", visA, execB],
      ["Executivo A → Visualizador", execA, visA],
    ];

    it("nas quatro rotas, empresa de outro dono é 404 — nos dois sentidos", async () => {
      for (const [label, viewer, owner] of pairs()) {
        const id = rows.get(owner.id)!.company;
        const results = {
          get: (await as(viewer).get(`/companies/${id}/enrichment`)).status,
          runs: (await as(viewer).get(`/companies/${id}/enrichment/runs`)).status,
          run: (await as(viewer).post(`/companies/${id}/enrichment/run`).send({})).status,
          field: (
            await as(viewer)
              .patch(`/companies/${id}/enrichment/field`)
              .send({ fieldKey: "legalName", value: "invasor" })
          ).status,
        };
        // o Visualizador não tem `business.write`: o guard de escrita barra (403) antes do recorte
        const write = viewer.id === visA.id ? 403 : 404;
        expect(results, label).toEqual({ get: 404, runs: 404, run: write, field: write });
      }
    });

    it("a escrita recusada não deixa rastro na empresa alheia", async () => {
      const id = rows.get(execB.id)!.company;
      await as(execA)
        .patch(`/companies/${id}/enrichment/field`)
        .send({ fieldKey: "legalName", value: "invasor" });
      const left = await getMigratorDb()
        .selectFrom("company_enrichment_fields")
        .select("id")
        .where("company_id", "=", id)
        .execute();
      expect(left).toHaveLength(0);
    });

    it("controle: o dono lê a PRÓPRIA empresa (200) e o org_admin lê a de qualquer um", async () => {
      const own = rows.get(execA.id)!.company;
      expect((await as(execA).get(`/companies/${own}/enrichment`)).status).toBe(200);
      expect((await as(execA).get(`/companies/${own}/enrichment/runs`)).status).toBe(200);
      const ownVis = rows.get(visA.id)!.company;
      expect((await as(visA).get(`/companies/${ownVis}/enrichment`)).status).toBe(200);
      const other = rows.get(execB.id)!.company;
      expect((await as(admin).get(`/companies/${other}/enrichment`)).status).toBe(200);
      expect((await as(admin).get(`/companies/${other}/enrichment/runs`)).status).toBe(200);
    });
  });

  describe("(a2) classe do bug: outras rotas por id de entidade já recortada", () => {
    it("trilha de valor da oportunidade alheia é 404, nos dois sentidos", async () => {
      for (const [viewer, owner] of [
        [execA, execB],
        [execB, execA],
        [visA, execB],
      ] as const) {
        const id = rows.get(owner.id)!.opportunity;
        expect((await as(viewer).get(`/value-trail/opportunities/${id}`)).status).toBe(404);
      }
    });

    it("PreSales por oportunidade (ficha, demandas) da oportunidade alheia é 404", async () => {
      for (const [viewer, owner] of [
        [execA, execB],
        [execB, execA],
        [visA, execB],
      ] as const) {
        const id = rows.get(owner.id)!.opportunity;
        const status = {
          demandas: (await as(viewer).get(`/presales/opportunities/${id}/demands`)).status,
          ficha: (await as(viewer).post(`/presales/opportunities/${id}/sheet-draft`).send({}))
            .status,
          criar: (
            await as(viewer).post(`/presales/opportunities/${id}/demands`).send({ sheet: {} })
          ).status,
        };
        const write = viewer.id === visA.id ? 403 : 404; // Visualizador: sem `business.write`
        expect(status).toEqual({ demandas: 404, ficha: write, criar: write });
      }
    });

    it("PreSales por demanda (reenviar, cancelar, reconciliar) da demanda alheia é 404 e nada é gravado", async () => {
      for (const [viewer, owner] of [
        [execA, execB],
        [execB, execA],
      ] as const) {
        const id = rows.get(owner.id)!.demand;
        const status = {
          reenviar: (await as(viewer).post(`/presales/demands/${id}/retry`).send({})).status,
          cancelar: (
            await as(viewer)
              .post(`/presales/demands/${id}/cancel`)
              .send({ justification: "pedido indevido de outro executivo" })
          ).status,
          reconciliar: (await as(viewer).post(`/presales/demands/${id}/reconcile`).send({})).status,
        };
        expect(status).toEqual({ reenviar: 404, cancelar: 404, reconciliar: 404 });
      }
      const pedidos = await getMigratorDb()
        .selectFrom("presales_demand_cancellations")
        .select("id")
        .where("demand_id", "in", [rows.get(execA.id)!.demand, rows.get(execB.id)!.demand])
        .execute();
      expect(pedidos).toHaveLength(0);
    });

    it("controle: o dono usa a PRÓPRIA oportunidade e o org_admin a de qualquer um", async () => {
      const own = rows.get(execA.id)!.opportunity;
      expect((await as(execA).get(`/value-trail/opportunities/${own}`)).status).toBe(200);
      expect((await as(execA).get(`/presales/opportunities/${own}/demands`)).status).toBe(200);
      const other = rows.get(execB.id)!.opportunity;
      expect((await as(admin).get(`/value-trail/opportunities/${other}`)).status).toBe(200);
      expect((await as(admin).get(`/presales/opportunities/${other}/demands`)).status).toBe(200);
    });
  });

  describe("(b) agenda, metas e funis — decisão do dono, 07/12/2026 (CRM-V)", () => {
    it("agenda: só o DONO e os participantes veem (Executivo A não vê o evento de B; nem o administrador, que não é dono nem participante)", async () => {
      const mine = rows.get(execA.id)!.event;
      const theirs = rows.get(execB.id)!.event;
      const seenByA = await calendar.list(tenantOf(org, execA), execA.email, {});
      const idsA = seenByA.map((e) => e.id);
      expect(idsA).toContain(mine);
      expect(idsA).not.toContain(theirs);
      // pedir a agenda de outro dono não amplia: o filtro só estreita o que já é visível
      const forced = await calendar.list(tenantOf(org, execA), execA.email, {
        ownerUserId: execB.id,
      });
      expect(forced.map((e) => e.id)).not.toContain(theirs);
      await expect(
        calendar.findById(tenantOf(org, execA), execA.email, theirs),
      ).rejects.toBeInstanceOf(NotFoundException);
      const seenByAdmin = (await calendar.list(tenantOf(org, admin), admin.email, {})).map(
        (e) => e.id,
      );
      expect(seenByAdmin).not.toContain(mine);
      expect(seenByAdmin).not.toContain(theirs);
    });

    it("metas: o Executivo A NÃO vê a meta de liderança de B (só a própria), nunca a meta pessoal de B; o administrador vê TODAS (CRM-V: liderança e pessoal)", async () => {
      const period = { periodStart: "2026-01-01", periodEnd: "2026-12-31", targetValue: 1000 };
      const lider = (await salesTargets.create(tenantOf(org, admin), admin.email, {
        ...period,
        userId: execB.id,
        metricKey: "receita_ganha",
      } as never)) as { id: string };
      const pessoal = (await salesTargets.create(tenantOf(org, execB), execB.email, {
        ...period,
        source: "pessoal",
        metricKey: "receita_ganha",
      } as never)) as { id: string };
      const idsA = (await salesTargets.list(tenantOf(org, execA), execA.email)).map((t) => t.id);
      expect(idsA, "meta de liderança do vendedor B: invisível ao Executivo A").not.toContain(
        lider.id,
      );
      expect(idsA, "meta pessoal de B nunca aparece a outro").not.toContain(pessoal.id);
      const idsAdmin = (await salesTargets.list(tenantOf(org, admin), admin.email)).map(
        (t) => t.id,
      );
      expect(idsAdmin).toContain(lider.id);
      expect(idsAdmin, "CRM-V: o administrador lê todas, inclusive a pessoal de B").toContain(
        pessoal.id,
      );
    });

    it("funis: todos os pipelines e etapas da organização são visíveis ao Executivo A (configuração, não linha de dono)", async () => {
      const listed = await pipelines.list(tenantOf(org, execA));
      const total = await getMigratorDb()
        .selectFrom("pipelines")
        .select("id")
        .where("organization_id", "=", org.id)
        .execute();
      expect(listed.map((p) => p.id).sort()).toEqual(total.map((p) => p.id).sort());
    });
  });

  describe("(c) lacunas do B2", () => {
    it("stakeholder: pessoa de OUTRO dono é recusada na confirmação; a própria passa a validação de escopo", async () => {
      const mine = rows.get(execA.id)!;
      const theirs = rows.get(execB.id)!;
      await linkSyntheticCompanyPerson(org, mine.company, theirs.person);
      await linkSyntheticCompanyPerson(org, mine.company, mine.person);
      await expect(
        stakeholders.confirm(tenantOf(org, execA), execA.email, mine.opportunity, execA.id, {
          personId: theirs.person,
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      const ok = await stakeholders.confirm(
        tenantOf(org, execA),
        execA.email,
        mine.opportunity,
        execA.id,
        { personId: mine.person } as never,
      );
      expect(ok).toBeTruthy();
      const gravados = await getMigratorDb()
        .selectFrom("opportunity_stakeholders")
        .select("person_id")
        .where("opportunity_id", "=", mine.opportunity)
        .execute();
      expect(gravados.map((s) => s.person_id)).toEqual([mine.person]);
    });

    it("evento de agenda: vincular oportunidade de OUTRO dono é recusado (400); a própria é aceita", async () => {
      const mine = rows.get(execA.id)!;
      const theirs = rows.get(execB.id)!;
      await expect(
        calendar.update(tenantOf(org, execA), execA.email, mine.event, {
          opportunityId: theirs.opportunity,
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      const linked = await calendar.update(tenantOf(org, execA), execA.email, mine.event, {
        opportunityId: mine.opportunity,
      } as never);
      expect(linked.opportunityId).toBe(mine.opportunity);
    });
  });
});
