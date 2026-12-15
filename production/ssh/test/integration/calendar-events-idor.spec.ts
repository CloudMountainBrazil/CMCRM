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
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * Regressão de CMCRM-P3-001 (Fase 3, segurança — Crítico): `calendar_events` é a agenda
 * PESSOAL sincronizada da conta Google/Outlook de cada usuário, não um registro de negócio
 * compartilhado. Antes deste fix, `list`/`findById`/`update`/`remove` não checavam
 * `owner_user_id` — qualquer usuário autenticado da MESMA organização lia, editava e
 * excluía o evento de QUALQUER outro usuário (RLS só isola entre organizações, nunca isolou
 * isso). Identidade do "chamador" é injetada por request via header de teste (nunca por
 * `tenantContext`/RLS — a barreira quebrada aqui é de AUTORIZAÇÃO por objeto na aplicação,
 * não de isolamento multi-tenant), para poder trocar de usuário sem subir um app por teste.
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

describe("calendar-events: recorte de posse (CMCRM-P3-001)", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let owner: { id: string; email: string };
  let intruder: { id: string; email: string };
  let admin: { id: string; email: string };
  let ownedEventId: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase03-calendar-idor");
    owner = await createSyntheticUser(org, "dono@calendar-idor.test", "member");
    intruder = await createSyntheticUser(org, "intruso@calendar-idor.test", "member");
    admin = await createSyntheticUser(org, "admin@calendar-idor.test", "org_admin");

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

  it("dono lista o próprio evento; intruso NUNCA vê o evento do dono na lista", async () => {
    ownedEventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "1:1 pessoal do dono",
    });

    const asOwner = await request(app.getHttpServer())
      .get("/calendar-events")
      .set("x-test-viewer-id", owner.id)
      .set("x-test-viewer-email", owner.email)
      .expect(200);
    expect(asOwner.body.map((e: { id: string }) => e.id)).toContain(ownedEventId);

    const asIntruder = await request(app.getHttpServer())
      .get("/calendar-events")
      .set("x-test-viewer-id", intruder.id)
      .set("x-test-viewer-email", intruder.email)
      .expect(200);
    expect(asIntruder.body.map((e: { id: string }) => e.id)).not.toContain(ownedEventId);

    // achado original: `ownerUserId` era aceito como query param livre — confirma que
    // pedir explicitamente o dono de outro usuário também não escapa mais do recorte.
    const asIntruderForcingOwner = await request(app.getHttpServer())
      .get(`/calendar-events?ownerUserId=${owner.id}`)
      .set("x-test-viewer-id", intruder.id)
      .set("x-test-viewer-email", intruder.email)
      .expect(200);
    expect(asIntruderForcingOwner.body.map((e: { id: string }) => e.id)).not.toContain(
      ownedEventId,
    );
  });

  it("intruso recebe 404 (não o evento) ao buscar por id o evento do dono", async () => {
    const eventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Consulta médica",
    });

    await request(app.getHttpServer())
      .get(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", intruder.id)
      .set("x-test-viewer-email", intruder.email)
      .expect(404);

    const asOwner = await request(app.getHttpServer())
      .get(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", owner.id)
      .set("x-test-viewer-email", owner.email)
      .expect(200);
    expect(asOwner.body.id).toBe(eventId);
  });

  it("intruso recebe 404 ao tentar PATCH do evento do dono, e o evento não é alterado", async () => {
    const eventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Título original",
    });

    await request(app.getHttpServer())
      .patch(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", intruder.id)
      .set("x-test-viewer-email", intruder.email)
      .send({ title: "Reescrito pelo intruso" })
      .expect(404);

    const row = await getMigratorDb()
      .selectFrom("calendar_events")
      .select("title")
      .where("id", "=", eventId)
      .executeTakeFirstOrThrow();
    expect(row.title).toBe("Título original");
  });

  it("intruso recebe 404 ao tentar DELETE do evento do dono, e o evento continua existindo", async () => {
    const eventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Evento que não pode sumir",
    });

    await request(app.getHttpServer())
      .delete(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", intruder.id)
      .set("x-test-viewer-email", intruder.email)
      .expect(404);

    const row = await getMigratorDb()
      .selectFrom("calendar_events")
      .select("id")
      .where("id", "=", eventId)
      .executeTakeFirst();
    expect(row).toBeDefined();
  });

  it("org_admin NÃO é exceção (CRM-V, decisão do dono 07/12/2026): sem ser dono nem participante, 404; como participante, vê e não edita (403)", async () => {
    const eventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Invisível para admin",
    });
    const asAdmin = (r: request.Test) =>
      r.set("x-test-viewer-id", admin.id).set("x-test-viewer-email", admin.email);

    await asAdmin(request(app.getHttpServer()).get(`/calendar-events/${eventId}`)).expect(404);
    await asAdmin(request(app.getHttpServer()).patch(`/calendar-events/${eventId}`))
      .send({ title: "Editado pelo admin" })
      .expect(404);

    const invited = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Admin convidado",
      attendeeUserIds: [admin.id],
    });
    const seen = await asAdmin(
      request(app.getHttpServer()).get(`/calendar-events/${invited}`),
    ).expect(200);
    expect(seen.body.id).toBe(invited);
    await asAdmin(request(app.getHttpServer()).patch(`/calendar-events/${invited}`))
      .send({ title: "Editado pelo admin" })
      .expect(403);
  });

  it("dono continua conseguindo editar e excluir o próprio evento (não é regressão funcional)", async () => {
    const eventId = await createSyntheticCalendarEvent(org, {
      ownerUserId: owner.id,
      title: "Evento do próprio dono",
    });

    const patched = await request(app.getHttpServer())
      .patch(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", owner.id)
      .set("x-test-viewer-email", owner.email)
      .send({ title: "Editado pelo próprio dono" })
      .expect(200);
    expect(patched.body.title).toBe("Editado pelo próprio dono");

    const removed = await request(app.getHttpServer())
      .delete(`/calendar-events/${eventId}`)
      .set("x-test-viewer-id", owner.id)
      .set("x-test-viewer-email", owner.email)
      .expect(200);
    expect(removed.body.id).toBe(eventId);
  });
});
