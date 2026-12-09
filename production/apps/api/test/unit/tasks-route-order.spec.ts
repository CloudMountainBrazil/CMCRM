import "reflect-metadata";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TasksController } from "../../src/modules/tasks/tasks.controller.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { BusinessWriteGuard } from "../../src/modules/permissions/business-write.guard.js";

/**
 * L6, item 5: em `TasksController`, `@Patch(":id")` é declarado ANTES de `@Patch("bulk")`. Prova
 * pelo roteador real (Fastify, o adaptador do produto) que `PATCH /tasks/bulk` chega em
 * `bulkAction`, e que um id de verdade continua indo para `update`.
 */
const servico = { bulkAction: vi.fn(), update: vi.fn() };
const guardaFalsa = {
  canActivate: (ctx: import("@nestjs/common").ExecutionContext) => {
    const req = ctx.switchToHttp().getRequest();
    req.tenantContext = { organizationId: "org" };
    req.authClaims = { email: "a@b.co" };
    return true;
  },
};

describe("TasksController — ordem das rotas PATCH (L6)", () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    const ref = await Test.createTestingModule({
      controllers: [TasksController],
      providers: [{ provide: TasksService, useValue: servico }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(guardaFalsa)
      .overrideGuard(BusinessWriteGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = ref.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it("PATCH /tasks/bulk vai para bulkAction, não para update(:id)", async () => {
    servico.bulkAction.mockResolvedValue({ ok: true });
    await request(app.getHttpServer())
      .patch("/tasks/bulk")
      .send({ ids: ["11111111-1111-4111-8111-111111111111"], action: "complete" })
      .expect(200);
    expect(servico.bulkAction).toHaveBeenCalledTimes(1);
    expect(servico.update).not.toHaveBeenCalled();
  });

  it("PATCH /tasks/<id> continua indo para update", async () => {
    servico.update.mockResolvedValue({ ok: true });
    await request(app.getHttpServer()).patch("/tasks/abc").send({ title: "x" }).expect(200);
    expect(servico.update).toHaveBeenCalledTimes(1);
  });
});
