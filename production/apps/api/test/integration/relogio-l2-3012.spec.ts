import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TasksModule } from "../../src/modules/tasks/tasks.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { AccountFactsService } from "../../src/modules/account-intelligence/account-facts.service.js";
import { TodayBriefingService } from "../../src/modules/today/today-briefing.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticTask,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** F02: prazo pelo dia no fuso da organização e conclusão de tarefa pelo relógio do banco. */
// 23h de 29/12 em São Paulo, 11h de 30/12 em Tóquio.
const INSTANTE = new Date("2026-12-30T02:00:00Z");

interface Lado {
  org: SyntheticOrg;
  user: SyntheticUser;
  companyId: string;
  app: NestFastifyApplication;
}

async function montar(nome: string, timezone: string): Promise<Lado> {
  const org = await createSyntheticOrg(nome);
  await getMigratorDb()
    .updateTable("organizations")
    .set({ timezone })
    .where("id", "=", org.id)
    .execute();
  const user = await createSyntheticUser(org, `admin@${nome}.test`, "org_admin");
  const companyId = await createSyntheticCompany(org, "Empresa");
  const stage = await createSyntheticPipelineStage(org);
  const opp = await createSyntheticOpportunity(org, companyId, stage, "Vence em 29/12");
  await getMigratorDb()
    .updateTable("opportunities")
    .set({ expected_close_date: "2026-12-29", next_action: "Revisar", owner_user_id: user.id })
    .where("id", "=", opp)
    .execute();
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
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return { org, user, companyId, app };
}

describe("F02: relógio", () => {
  let sp: Lado;
  let tk: Lado;

  beforeAll(async () => {
    sp = await montar("l2-sp", "America/Sao_Paulo");
    tk = await montar("l2-tk", "Asia/Tokyo");
  });
  afterEach(() => vi.useRealTimers());
  afterAll(async () => {
    for (const lado of [sp, tk]) {
      await lado.app.close();
      await deleteSyntheticOrg(lado.org.id);
    }
    await closeTestDbConnections();
  });

  const fatos = (lado: Lado, now: Date) =>
    new AccountFactsService(getAppDb()).collect(
      tenantOf(lado.org, lado.user),
      lado.companyId,
      null,
      now,
    );
  const vencida = async (lado: Lado, now: Date) => {
    const { health, risks } = await fatos(lado, now);
    return {
      contador: health.metrics.openOpportunitiesOverdueClose,
      texto: JSON.stringify(risks).match(/vencida há (\d+) dia/)?.[1] ?? null,
    };
  };

  it("conta: o mesmo instante vence em Tóquio e ainda não em São Paulo", async () => {
    expect(await vencida(sp, INSTANTE)).toEqual({ contador: 0, texto: null });
    expect(await vencida(tk, INSTANTE)).toEqual({ contador: 1, texto: "1" });
  });

  it("conta: em São Paulo vence na virada local (03h UTC), não antes", async () => {
    expect((await vencida(sp, new Date("2026-12-30T02:59:59Z"))).contador).toBe(0);
    expect((await vencida(sp, new Date("2026-12-30T03:00:00Z"))).contador).toBe(1);
  });

  it("resumo do dia: cada organização lê a linha do próprio dia", async () => {
    for (const [lado, dia] of [
      [sp, "2026-12-29"],
      [tk, "2026-12-30"],
    ] as const) {
      await getMigratorDb()
        .insertInto("daily_briefings")
        .values({
          organization_id: lado.org.id,
          user_id: lado.user.id,
          briefing_date: dia,
          lines: JSON.stringify([dia]),
          status: "concluido",
        })
        .execute();
    }
    vi.useFakeTimers({ toFake: ["Date"], now: INSTANTE });
    const service = new TodayBriefingService(getAppDb(), {} as never, {} as never);
    expect((await service.get(tenantOf(sp.org, sp.user), sp.user.id)).lines).toEqual([
      "2026-12-29",
    ]);
    expect((await service.get(tenantOf(tk.org, tk.user), tk.user.id)).lines).toEqual([
      "2026-12-30",
    ]);
  });

  const nova = (lado: Lado) =>
    createSyntheticTask(lado.org, { title: "t", assigneeUserId: lado.user.id });
  const linha = (id: string) =>
    getMigratorDb()
      .selectFrom("tasks")
      .select(["status", "completed_at as completedAt"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
  const instante = async (id: string) => {
    const { completedAt } = await linha(id);
    return completedAt ? new Date(completedAt).toISOString() : null;
  };
  const http = (lado: Lado) => request(lado.app.getHttpServer());
  const concluir = (lado: Lado, id: string) =>
    http(lado).patch(`/tasks/${id}/complete`).expect(200);
  const editar = (lado: Lado, id: string, corpo: object) =>
    http(lado).patch(`/tasks/${id}`).send(corpo).expect(200);
  const lote = (lado: Lado, ids: string[]) =>
    http(lado).patch("/tasks/bulk").send({ ids, action: "complete" }).expect(200);

  it("conclusão usa o relógio do banco, não o do servidor da aplicação", async () => {
    const id = await nova(sp);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2031-05-05T00:00:00Z") });
    await concluir(sp, id);
    vi.useRealTimers();
    const { completedAt } = await linha(id);
    expect(Math.abs(new Date(completedAt!).getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("reconcluir pelas três rotas não muda o instante; reabrir limpa; concluir de novo marca outro", async () => {
    const id = await nova(sp);
    await concluir(sp, id);
    const primeiro = await instante(id);
    await concluir(sp, id);
    await editar(sp, id, { status: "concluida" });
    await lote(sp, [id]);
    expect(await instante(id)).toBe(primeiro);
    await editar(sp, id, { title: "outro título" });
    expect(await instante(id)).toBe(primeiro);
    await editar(sp, id, { status: "aberta" });
    expect(await linha(id)).toEqual({ status: "aberta", completedAt: null });
    await concluir(sp, id);
    expect(await instante(id)).not.toBe(primeiro);
  });

  it("conclusões simultâneas gravam um único instante", async () => {
    const id = await nova(sp);
    const respostas = await Promise.all(Array.from({ length: 10 }, () => concluir(sp, id)));
    expect(new Set(respostas.map((r) => r.body.completedAt))).toEqual(
      new Set([await instante(id)]),
    );
  });

  it("lotes sobrepostos, em ordem inversa e ao mesmo tempo, terminam sem impasse", async () => {
    const ids = await Promise.all(Array.from({ length: 30 }, () => nova(sp)));
    for (let volta = 0; volta < 5; volta += 1) {
      await Promise.all([lote(sp, ids), lote(sp, [...ids].reverse()), lote(sp, ids)]);
    }
    expect(
      (await Promise.all(ids.map(linha))).every((l) => l.status === "concluida" && l.completedAt),
    ).toBe(true);
  });

  it("a outra organização não conclui nem reabre a tarefa alheia", async () => {
    const id = await nova(sp);
    await http(tk).patch(`/tasks/${id}/complete`).expect(404);
    expect((await lote(tk, [id])).body).toEqual({ updated: 0, skipped: [id] });
    expect(await linha(id)).toEqual({ status: "aberta", completedAt: null });
  });
});
