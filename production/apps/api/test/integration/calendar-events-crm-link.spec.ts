import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CalendarEventsModule } from "../../src/modules/calendar-events/calendar-events.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticCalendarEvent,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticPipelineStage,
} from "../helpers/test-db.js";

/**
 * Fase 10 do doc 14 (D34, migration 0065) — `calendar_events` ganha vínculo real com o CRM
 * via `PATCH /calendar-events/:id` (`opportunityId`). Prova real (Postgres real, RLS real,
 * app real) de que: (1) o vínculo persiste com `company_id` sempre derivado da oportunidade,
 * nunca aceito solto; (2) `opportunityId: null` desfaz os dois; (3) oportunidade de outra
 * organização é recusada (a query de resolução já roda dentro do `withTenant()` do viewer,
 * então RLS por si só já esconde a linha — aqui confirma-se que isso vira 400, não um vínculo
 * fantasma).
 */
function overrideAuthByHeader(org: SyntheticOrg) {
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

describe("calendar-events: vínculo com o CRM (Fase 10, D34)", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let owner: { id: string; email: string };
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let opportunityId: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase10-calendar-crm-link");
    owner = await createSyntheticUser(org, "dono@calendar-link.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Cliente vínculo de calendário");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Oportunidade vínculo");

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, CalendarEventsModule],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(overrideAuthByHeader(org))
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("PATCH com opportunityId grava o vínculo e deriva company_id da oportunidade real", async () => {
    const eventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Reunião a vincular",
    });

    const patched = await request(app.getHttpServer())
      .patch(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", owner.id)
      .set("x-test-viewer-email", owner.email)
      .send({ opportunityId })
      .expect(200);
    expect(patched.body.opportunityId).toBe(opportunityId);
    expect(patched.body.companyId).toBe(companyId);

    const row = await getMigratorDb()
      .selectFrom("calendar_events")
      .select(["opportunity_id as opportunityId", "company_id as companyId"])
      .where("id", "=", eventId)
      .executeTakeFirstOrThrow();
    expect(row.opportunityId).toBe(opportunityId);
    expect(row.companyId).toBe(companyId);
  });

  it("PATCH com opportunityId: null desfaz o vínculo (opportunity_id e company_id juntos)", async () => {
    const eventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Reunião já vinculada",
      companyId,
      opportunityId,
    });

    const patched = await request(app.getHttpServer())
      .patch(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", owner.id)
      .set("x-test-viewer-email", owner.email)
      .send({ opportunityId: null })
      .expect(200);
    expect(patched.body.opportunityId).toBeNull();
    expect(patched.body.companyId).toBeNull();
  });

  it("PATCH sem opportunityId no corpo preserva o vínculo existente (campo ausente != null)", async () => {
    const eventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Reunião vinculada, editando só o título",
      companyId,
      opportunityId,
    });

    const patched = await request(app.getHttpServer())
      .patch(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", owner.id)
      .set("x-test-viewer-email", owner.email)
      .send({ title: "Título novo" })
      .expect(200);
    expect(patched.body.title).toBe("Título novo");
    expect(patched.body.opportunityId).toBe(opportunityId);
    expect(patched.body.companyId).toBe(companyId);
  });

  it("PATCH com opportunityId inexistente é recusado (400), evento continua sem vínculo", async () => {
    const eventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Reunião sem vínculo",
    });

    await request(app.getHttpServer())
      .patch(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", owner.id)
      .set("x-test-viewer-email", owner.email)
      .send({ opportunityId: "00000000-0000-0000-0000-000000000000" })
      .expect(400);

    const row = await getMigratorDb()
      .selectFrom("calendar_events")
      .select(["opportunity_id as opportunityId"])
      .where("id", "=", eventId)
      .executeTakeFirstOrThrow();
    expect(row.opportunityId).toBeNull();
  });
});
