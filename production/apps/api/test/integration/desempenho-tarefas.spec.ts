import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TasksModule } from "../../src/modules/tasks/tasks.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticTask,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** R4-3-004: resposta é confirmação explícita, e o desempenho respeita a carteira. */
describe("desempenho de tarefas e resposta ao cliente", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let vendedor: SyntheticUser;
  let outro: SyntheticUser;
  let empresa: string;
  let comoVendedor: NestFastifyApplication;
  let comoOutro: NestFastifyApplication;

  async function app(user: SyntheticUser) {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        TasksModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
          req.authClaims = { email: user.email, sub: user.id };
          return true;
        },
      })
      .compile();
    const nest = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    nest.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await nest.init();
    await nest.getHttpAdapter().getInstance().ready();
    return nest;
  }

  async function tarefa(
    dono: SyntheticUser,
    valores: { due_at?: string; status?: string; completed_at?: string; company_id?: string },
  ) {
    const id = await createSyntheticTask(org, {
      title: "tarefa do desempenho",
      assigneeUserId: dono.id,
    });
    if (Object.keys(valores).length)
      await getMigratorDb().updateTable("tasks").set(valores).where("id", "=", id).execute();
    return id;
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("desempenho");
    admin = await createSyntheticUser(org, `adm-${org.id}@t.invalid`, "org_admin");
    vendedor = await createSyntheticUser(org, `v-${org.id}@t.invalid`);
    outro = await createSyntheticUser(org, `o-${org.id}@t.invalid`);
    empresa = await createSyntheticCompany(org, "Cliente do desempenho");
    comoVendedor = await app(vendedor);
    comoOutro = await app(outro);
  }, 60_000);

  afterAll(async () => {
    await comoVendedor?.close();
    await comoOutro?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("dez vencimentos: 30% de atraso e uma pendência, só na carteira de quem olha", async () => {
    const dia = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    for (let i = 0; i < 7; i += 1)
      await tarefa(vendedor, { due_at: dia(10), status: "concluida", completed_at: dia(11) });
    for (let i = 0; i < 2; i += 1)
      await tarefa(vendedor, { due_at: dia(10), status: "concluida", completed_at: dia(8) });
    await tarefa(vendedor, { due_at: dia(10) });
    await tarefa(vendedor, { due_at: dia(-10) }); // ainda não venceu
    await tarefa(admin, { due_at: dia(10) }); // de outra carteira

    const r = await request(comoVendedor.getHttpServer()).get("/tasks/metrics/performance");
    expect(r.status).toBe(200);
    expect(r.body.atraso).toEqual({
      base: 10,
      noPrazo: 7,
      comAtraso: 2,
      emAtraso: 1,
      percentual: 30,
    });
    expect(r.body.resposta.medianaMinutosUteis).toBeNull();
    const vazio = await request(comoOutro.getHttpServer()).get(
      `/tasks/metrics/performance?assigneeUserId=${vendedor.id}`,
    );
    expect(vazio.body.atraso).toMatchObject({ base: 0, percentual: null });
  });

  it("status e conclusão não são resposta; a confirmação é, e vale a primeira", async () => {
    const id = await tarefa(vendedor, { company_id: empresa });
    const http = () => request(comoVendedor.getHttpServer());
    await getMigratorDb()
      .updateTable("tasks")
      .set({ status: "concluida" })
      .where("id", "=", id)
      .execute();
    const antes = await http().get("/tasks/metrics/performance");
    expect(antes.body.resposta).toMatchObject({ respondidas: 0, pendentes: 1 });

    const um = await http().post(`/tasks/${id}/client-response`).send({});
    expect(um.status).toBe(201);
    expect(um.body.firstResponseAt).toBeTruthy();
    const dois = await http().post(`/tasks/${id}/client-response`).send({});
    expect(dois.body.firstResponseAt).toBe(um.body.firstResponseAt);
    const depois = await http().get("/tasks/metrics/performance");
    expect(depois.body.resposta).toMatchObject({ respondidas: 1, pendentes: 0 });
  });

  it("recusa carteira alheia, tarefa sem cliente, data futura e anterior à atribuição", async () => {
    const id = await tarefa(vendedor, { company_id: empresa });
    const interna = await tarefa(vendedor, {});
    const alheio = await request(comoOutro.getHttpServer())
      .post(`/tasks/${id}/client-response`)
      .send({});
    expect(alheio.status).toBe(404);
    const http = () => request(comoVendedor.getHttpServer());
    expect((await http().post(`/tasks/${interna}/client-response`).send({})).status).toBe(400);
    for (const respondedAt of ["2999-01-01T00:00:00Z", "2001-01-01T00:00:00Z", "ontem"]) {
      expect((await http().post(`/tasks/${id}/client-response`).send({ respondedAt })).status).toBe(
        400,
      );
    }
    expect((await http().get("/tasks/metrics/performance?from=2026-13-40")).status).toBe(400);
  });
});
