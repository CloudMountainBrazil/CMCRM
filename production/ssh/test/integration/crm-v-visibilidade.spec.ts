import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import type { ExecutionContext } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AiKnowledgeModule } from "../../src/modules/ai-knowledge/ai-knowledge.module.js";
import { AiMemoryModule } from "../../src/modules/ai-memory/ai-memory.module.js";
import { AutomationsModule } from "../../src/modules/automations/automations.module.js";
import { CalendarEventsModule } from "../../src/modules/calendar-events/calendar-events.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { PipelinesModule } from "../../src/modules/pipelines/pipelines.module.js";
import { SalesTargetsModule } from "../../src/modules/sales-targets/sales-targets.module.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCalendarEvent,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-V (dono, 07/12/2026, "Cada um no seu papel") — matriz perfil x entidade x operação, por HTTP:
 *  - PIPELINES: todos leem, só o administrador altera (403 aos demais);
 *  - METAS: Executivo vê a PRÓPRIA; o Visualizador, só a PRÓPRIA (CRM-L3b desfez a leitura da organização do CRM-L3); Gestor e
 *    Administrador veem TODAS as de liderança; meta pessoal só do dono; fora do escopo = 404;
 *  - AGENDA: só o DONO do evento e os PARTICIPANTES (`attendee_user_ids`); fora = 404;
 *    participante que tenta alterar/apagar = 403.
 * Item extra (SEGINFO/QUALITY): ai-knowledge, ai-memory e automações são administrativos, sem
 * recorte por dono; Executivo e Visualizador recebem 403.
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

const PERIOD = { periodStart: "2026-01-01", periodEnd: "2026-12-31", targetValue: 1000 };

describe("CRM-V: visibilidade de funis, metas e agenda (matriz por perfil)", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let execA: SyntheticUser;
  let execB: SyntheticUser;
  let gestor: SyntheticUser;
  let diretor: SyntheticUser;
  let pre: SyntheticUser;
  let vis: SyntheticUser;
  let admin: SyntheticUser;
  let pipelineId: string;
  let stageId: string;

  async function member(email: string, slug: string): Promise<SyntheticUser> {
    const user = await createSyntheticUser(org, email, "member");
    await assignProfileBySlug(org, user.id, slug);
    return user;
  }

  const as = (user: SyntheticUser) => {
    const h = (r: request.Test) =>
      r.set("x-test-viewer-id", user.id).set("x-test-viewer-email", user.email);
    const s = () => request(app.getHttpServer());
    return {
      get: (u: string) => h(s().get(u)),
      post: (u: string) => h(s().post(u)),
      patch: (u: string) => h(s().patch(u)),
      del: (u: string) => h(s().delete(u)),
    };
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-v");
    execA = await member("exec-a@crmv.test", "executivo-comercial");
    execB = await member("exec-b@crmv.test", "executivo-comercial");
    gestor = await member("gestor@crmv.test", "gestor-comercial");
    diretor = await member("diretor@crmv.test", "diretor-comercial");
    pre = await member("pre@crmv.test", "pre-vendas");
    vis = await member("vis@crmv.test", "visualizador");
    admin = await createSyntheticUser(org, "admin@crmv.test", "org_admin");
    ({ pipelineId, stageId } = await createSyntheticPipelineStage(org));

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PipelinesModule,
        SalesTargetsModule,
        CalendarEventsModule,
        AiKnowledgeModule,
        AiMemoryModule,
        AutomationsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(authByHeader(org))
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 90000);

  afterAll(async () => {
    await app?.close();
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  describe("pipelines: todos leem, só o administrador altera", () => {
    const everyone = () => [execA, execB, gestor, diretor, pre, vis, admin];

    it("leitura: todos os perfis veem o funil e as etapas (200)", async () => {
      for (const u of everyone()) {
        const res = await as(u).get("/pipelines");
        expect(res.status, u.email).toBe(200);
        const p = (res.body as Array<{ id: string }>).find((x) => x.id === pipelineId);
        expect(p, u.email).toBeDefined();
      }
    });

    it("escrita: todo perfil que não é administrador recebe 403 em cada rota de escrita", async () => {
      for (const u of [execA, execB, gestor, diretor, pre, vis]) {
        const calls = [
          await as(u).post("/pipelines").send({ name: "X" }),
          await as(u).patch(`/pipelines/${pipelineId}`).send({ name: "Y" }),
          await as(u).patch(`/pipelines/${pipelineId}/default`).send({}),
          await as(u).del(`/pipelines/${pipelineId}`),
          await as(u).post(`/pipelines/${pipelineId}/stages`).send({ name: "Z", type: "aberta" }),
          await as(u).patch(`/pipelines/stages/${stageId}`).send({ name: "Z" }),
          await as(u).patch(`/pipelines/stages/${stageId}/order`).send({ order: 1 }),
          await as(u).patch(`/pipelines/stages/${stageId}/active`).send({ active: false }),
          await as(u).del(`/pipelines/stages/${stageId}`),
        ];
        expect(
          calls.map((c) => c.status),
          u.email,
        ).toEqual(calls.map(() => 403));
      }
    });

    it("escrita: o administrador altera (200/201)", async () => {
      const created = await as(admin).post("/pipelines").send({ name: "Funil do admin" });
      expect(created.status).toBe(201);
      const renamed = await as(admin)
        .patch(`/pipelines/${pipelineId}`)
        .send({ name: "Funil renomeado" });
      expect(renamed.status).toBe(200);
    });
  });

  describe("metas: Executivo vê a PRÓPRIA; Gestor, Diretor e Administrador veem TODAS", () => {
    const ids: Record<string, string> = {};
    const listIds = async (u: SyntheticUser) =>
      ((await as(u).get("/sales-targets")).body as Array<{ id: string }>).map((t) => t.id);

    beforeAll(async () => {
      const mk = async (key: string, body: Record<string, unknown>, u = admin) => {
        const res = await as(u).post("/sales-targets").send(body);
        expect(res.status, key).toBe(201);
        ids[key] = (res.body as { id: string }).id;
      };
      await mk("liderA", { ...PERIOD, userId: execA.id, metricKey: "receita_ganha" });
      await mk("liderB", { ...PERIOD, userId: execB.id, metricKey: "receita_ganha" });
      await mk("org", { ...PERIOD, metricKey: "receita_ganha" });
      await mk("liderVis", { ...PERIOD, userId: vis.id, metricKey: "receita_ganha" });
      await mk("pessoalB", { ...PERIOD, source: "pessoal", metricKey: "receita_ganha" }, execB);
    });

    it("leitura: matriz de quem vê o quê", async () => {
      const a = await listIds(execA);
      expect(a).toContain(ids.liderA);
      expect(a).not.toContain(ids.liderB);
      expect(a).not.toContain(ids.org);
      expect(a).not.toContain(ids.pessoalB);

      const b = await listIds(execB);
      expect(b).toContain(ids.liderB);
      expect(b).toContain(ids.pessoalB);
      expect(b).not.toContain(ids.liderA);

      // Gestor, Diretor e Administrador: TODAS (liderança, organização e pessoal de B)
      for (const u of [gestor, diretor, admin]) {
        const all = await listIds(u);
        expect(all, u.email).toEqual(
          expect.arrayContaining([ids.liderA, ids.liderB, ids.org, ids.pessoalB]),
        );
      }
      // Pré-vendas: só o próprio -> não tem meta própria.
      expect(await listIds(pre)).toEqual([]);
      // CRM-L3b (decisão do dono, catálogo §10): o Visualizador lê SÓ a própria meta — nem a da
      // organização (o CRM-L3 a dava, e falha aqui na f66f34d6), nem a de outro vendedor.
      expect(await listIds(vis)).toEqual([ids.liderVis]);
    });

    it("escrita: fora do escopo = 404 (como o inexistente); sem permissão = 403", async () => {
      // Executivo A em meta de liderança de B e da organização: 404 (nem confirma que existe)
      for (const k of ["liderB", "org", "pessoalB"]) {
        expect(
          (await as(execA).patch(`/sales-targets/${ids[k]}`).send({ targetValue: 5 })).status,
          k,
        ).toBe(404);
        expect((await as(execA).del(`/sales-targets/${ids[k]}`)).status, k).toBe(404);
      }
      // Executivo B na de A, nos dois sentidos
      expect(
        (await as(execB).patch(`/sales-targets/${ids.liderA}`).send({ targetValue: 5 })).status,
      ).toBe(404);
      // Visualizador: fora do escopo = 404; e sem permissão de escrever nem na própria
      expect(
        (await as(vis).patch(`/sales-targets/${ids.liderA}`).send({ targetValue: 5 })).status,
      ).toBe(404);
      // Executivo A cadastra meta de liderança para B (ou para a organização): 403
      const forB = await as(execA)
        .post("/sales-targets")
        .send({ ...PERIOD, userId: execB.id, metricKey: "novos_leads" });
      expect(forB.status).toBe(403);
      const forOrg = await as(execA)
        .post("/sales-targets")
        .send({ ...PERIOD, metricKey: "novos_leads" });
      expect(forOrg.status).toBe(403);
      // Meta da organização fora do escopo do Visualizador: 404 (como a inexistente), nunca 200
      expect(
        (await as(vis).patch(`/sales-targets/${ids.org}`).send({ targetValue: 5 })).status,
      ).toBe(404);
      expect((await as(vis).del(`/sales-targets/${ids.org}`)).status).toBe(404);
      // A PRÓPRIA meta ele vê mas não altera: sem `sales_targets.write` = 403
      expect(
        (await as(vis).patch(`/sales-targets/${ids.liderVis}`).send({ targetValue: 5 })).status,
      ).toBe(403);
      // Visualizador cadastrar: 403 (sem sales_targets.write)
      expect(
        (
          await as(vis)
            .post("/sales-targets")
            .send({ ...PERIOD, userId: vis.id, metricKey: "novos_leads" })
        ).status,
      ).toBe(403);
      // Executivo A altera a PRÓPRIA meta de liderança: 200
      expect(
        (await as(execA).patch(`/sales-targets/${ids.liderA}`).send({ targetValue: 2000 })).status,
      ).toBe(200);
      // Quem lê todas não altera meta PESSOAL alheia: 403 (sabe que existe); Diretor altera a de liderança
      expect(
        (await as(gestor).patch(`/sales-targets/${ids.pessoalB}`).send({ targetValue: 5 })).status,
      ).toBe(403);
      // Administrador altera e apaga a de B
      expect(
        (await as(admin).patch(`/sales-targets/${ids.liderB}`).send({ targetValue: 3000 })).status,
      ).toBe(200);
    });
  });

  describe("metas: escrita de quem lê todas (CRM-FIX) — a mesma regra da leitura, sem escrita mais larga", () => {
    const meta: Record<string, string> = {};

    beforeAll(async () => {
      const mk = async (key: string, body: Record<string, unknown>, u = admin) => {
        const res = await as(u).post("/sales-targets").send(body);
        expect(res.status, key).toBe(201);
        meta[key] = (res.body as { id: string }).id;
      };
      await mk("liderA", { ...PERIOD, userId: execA.id, metricKey: "ticket_medio" });
      await mk("pessoalB", { ...PERIOD, source: "pessoal", metricKey: "ticket_medio" }, execB);
    });

    it("Diretor: meta PESSOAL alheia que ele lê = 403 (PATCH e DELETE); a meta continua intacta", async () => {
      expect(
        (await as(diretor).patch(`/sales-targets/${meta.pessoalB}`).send({ targetValue: 5 }))
          .status,
      ).toBe(403);
      expect((await as(diretor).del(`/sales-targets/${meta.pessoalB}`)).status).toBe(403);
      const dono = (await as(execB).get("/sales-targets")).body as Array<{
        id: string;
        targetValue: number;
      }>;
      expect(Number(dono.find((t) => t.id === meta.pessoalB)?.targetValue)).toBe(
        PERIOD.targetValue,
      );
    });

    it("Diretor: o que o perfil permite (sales_targets.write) segue valendo — meta de liderança de outro = 200", async () => {
      expect(
        (await as(diretor).patch(`/sales-targets/${meta.liderA}`).send({ targetValue: 7000 }))
          .status,
      ).toBe(200);
    });

    it("Gestor: lê todas, mas escreve nada — o perfil não tem sales_targets.write (decisão do dono fala de VER)", async () => {
      const all = ((await as(gestor).get("/sales-targets")).body as Array<{ id: string }>).map(
        (t) => t.id,
      );
      expect(all).toEqual(expect.arrayContaining([meta.liderA, meta.pessoalB]));
      // liderança de outro: 403 (e não 404 — ele a lê)
      expect(
        (await as(gestor).patch(`/sales-targets/${meta.liderA}`).send({ targetValue: 5 })).status,
      ).toBe(403);
      expect((await as(gestor).del(`/sales-targets/${meta.liderA}`)).status).toBe(403);
      // pessoal alheia: 403
      expect(
        (await as(gestor).patch(`/sales-targets/${meta.pessoalB}`).send({ targetValue: 5 })).status,
      ).toBe(403);
      expect((await as(gestor).del(`/sales-targets/${meta.pessoalB}`)).status).toBe(403);
      // cadastrar meta de liderança ou da organização: 403
      expect(
        (
          await as(gestor)
            .post("/sales-targets")
            .send({ ...PERIOD, userId: execA.id, metricKey: "novos_leads" })
        ).status,
      ).toBe(403);
      expect(
        (
          await as(gestor)
            .post("/sales-targets")
            .send({ ...PERIOD, metricKey: "novos_leads" })
        ).status,
      ).toBe(403);
    });
  });

  describe("agenda: só o dono e os participantes", () => {
    let evA: string; // dono execA, participante execB
    let evB: string; // dono execB, sem participantes
    const listIds = async (u: SyntheticUser) =>
      (
        (await as(u).get("/calendar-events?from=2000-01-01&to=2100-01-01")).body as Array<{
          id: string;
        }>
      ).map((e) => e.id);

    beforeAll(async () => {
      evA = await createSyntheticCalendarEvent(org, {
        ownerUserId: execA.id,
        title: "Evento de A",
        attendeeUserIds: [execB.id],
      });
      evB = await createSyntheticCalendarEvent(org, {
        ownerUserId: execB.id,
        title: "Evento de B",
      });
    });

    it("leitura: dono e participante veem; não participante (Gestor, Diretor, Pré-vendas, Visualizador, Administrador) não vê", async () => {
      expect(await listIds(execA)).toEqual(expect.arrayContaining([evA]));
      expect(await listIds(execA)).not.toContain(evB);
      expect(await listIds(execB)).toEqual(expect.arrayContaining([evA, evB]));
      for (const u of [gestor, diretor, pre, vis, admin]) {
        const seen = await listIds(u);
        expect(seen, u.email).not.toContain(evA);
        expect(seen, u.email).not.toContain(evB);
        expect((await as(u).get(`/calendar-events/${evA}`)).status, u.email).toBe(404);
      }
      expect((await as(execA).get(`/calendar-events/${evA}`)).status).toBe(200);
      expect((await as(execB).get(`/calendar-events/${evA}`)).status).toBe(200);
      expect((await as(execA).get(`/calendar-events/${evB}`)).status).toBe(404);
      // pedir a agenda de outro dono não amplia
      const forced = await as(execA).get(
        `/calendar-events?ownerUserId=${execB.id}&from=2000-01-01&to=2100-01-01`,
      );
      expect((forced.body as Array<{ id: string }>).map((e) => e.id)).not.toContain(evB);
    });

    it("escrita: participante = 403; não participante (inclusive administrador) = 404; dono = 200", async () => {
      expect((await as(execB).patch(`/calendar-events/${evA}`).send({ title: "x" })).status).toBe(
        403,
      );
      expect((await as(execB).del(`/calendar-events/${evA}`)).status).toBe(403);
      for (const u of [gestor, admin]) {
        expect(
          (await as(u).patch(`/calendar-events/${evA}`).send({ title: "x" })).status,
          u.email,
        ).toBe(404);
        expect((await as(u).del(`/calendar-events/${evA}`)).status, u.email).toBe(404);
      }
      // Visualizador não tem `business.write`: o guard da rota recusa antes (403).
      expect((await as(vis).patch(`/calendar-events/${evA}`).send({ title: "x" })).status).toBe(
        403,
      );
      expect(
        (await as(execA).patch(`/calendar-events/${evA}`).send({ title: "Evento de A (editado)" }))
          .status,
      ).toBe(200);
    });

    it("o dono convida: create/update gravam participantes da organização; id estranho = 400", async () => {
      const when = { startsAt: "2026-12-10T12:00:00Z", endsAt: "2026-12-10T13:00:00Z" };
      const created = await as(execA)
        .post("/calendar-events")
        .send({ title: "Reunião", ...when, attendeeUserIds: [gestor.id] });
      expect(created.status).toBe(201);
      const id = (created.body as { id: string }).id;
      expect(await listIds(gestor)).toContain(id);
      expect(await listIds(vis)).not.toContain(id);
      const swapped = await as(execA)
        .patch(`/calendar-events/${id}`)
        .send({ attendeeUserIds: [vis.id] });
      expect(swapped.status).toBe(200);
      expect(await listIds(gestor)).not.toContain(id);
      expect(await listIds(vis)).toContain(id);
      const bad = await as(execA)
        .post("/calendar-events")
        .send({
          title: "Reunião 2",
          ...when,
          attendeeUserIds: ["00000000-0000-4000-8000-000000000001"],
        });
      expect(bad.status).toBe(400);
    });
  });

  describe("item extra: ai-knowledge, ai-memory e automações são administrativos (sem recorte por dono)", () => {
    const routes: Array<[string, string]> = [
      ["get", "/ai-knowledge"],
      ["get", "/ai-memory"],
      ["patch", "/ai-memory/00000000-0000-4000-8000-000000000001/archive"],
      ["get", "/automation-rules"],
      ["get", "/automation-rules/00000000-0000-4000-8000-000000000001/runs"],
    ];

    it("Executivo e Visualizador recebem 403 nas cinco rotas", async () => {
      for (const u of [execA, vis]) {
        for (const [method, url] of routes) {
          const res = await (as(u) as unknown as Record<string, (x: string) => request.Test>)[
            method
          ]!(url);
          expect(res.status, `${u.email} ${method} ${url}`).toBe(403);
        }
      }
    });

    it("o administrador acessa (200); ai-memory lista também para quem tem ai.governance (Gestor)", async () => {
      expect((await as(admin).get("/ai-knowledge")).status).toBe(200);
      expect((await as(admin).get("/ai-memory")).status).toBe(200);
      expect((await as(admin).get("/automation-rules")).status).toBe(200);
      expect((await as(gestor).get("/ai-memory")).status).toBe(200);
      // archive só administrador: Gestor leva 403
      expect(
        (await as(gestor).patch("/ai-memory/00000000-0000-4000-8000-000000000001/archive")).status,
      ).toBe(403);
    });
  });
});
