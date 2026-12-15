import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { BadRequestException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-Q3 (c), decisão do dono (15/12/2026) — "Bloquear": `POST /opportunities` com `stageId` de
 * etapa ganha/perdida pulava as regras de fechamento (a linha entrava `aberta` numa etapa de
 * fechamento). Agora a API recusa com 400 e mensagem clara; o fechamento passa por `moveStage`.
 */
describe("CRM-Q3 (c): oportunidade não nasce em etapa ganha/perdida", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let companyId: string;
  let pipelineId: string;
  const etapa: Record<"aberta" | "ganha" | "perdida", string> = {
    aberta: "",
    ganha: "",
    perdida: "",
  };
  let service: OpportunitiesService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("q3-etapa-fechada");
    admin = await createSyntheticUser(org, "admin@q3-etapa.test", "org_admin");
    companyId = await createSyntheticCompany(org, "Empresa Q3 etapa");
    const db = getMigratorDb();
    const pipeline = await db
      .insertInto("pipelines")
      .values({ organization_id: org.id, name: "Pipeline Q3", is_default: true })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    pipelineId = pipeline.id;
    let ordem = 1;
    for (const tipo of ["aberta", "ganha", "perdida"] as const) {
      const s = await db
        .insertInto("stages")
        .values({
          organization_id: org.id,
          pipeline_id: pipelineId,
          key: tipo,
          name: tipo,
          stage_order: ordem++,
          type: tipo,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      etapa[tipo] = s.id;
    }
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(OpportunitiesService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const contar = async () =>
    Number(
      (
        await getMigratorDb()
          .selectFrom("opportunities")
          .select((eb) => eb.fn.countAll<string>().as("n"))
          .where("organization_id", "=", org.id)
          .executeTakeFirstOrThrow()
      ).n,
    );

  it.each(["ganha", "perdida"] as const)(
    "stageId de etapa %s: 400 com mensagem clara e nada gravado",
    async (tipo) => {
      const antes = await contar();
      const tentativa = service.create(tenantOf(org, admin), admin.email, {
        name: `Nasce ${tipo}`,
        companyId,
        pipelineId,
        stageId: etapa[tipo],
      } as never);
      await expect(tentativa).rejects.toThrow(BadRequestException);
      await expect(tentativa).rejects.toThrow(/não pode nascer em etapa ganha ou perdida/);
      expect(await contar()).toBe(antes);
    },
  );

  it("stageId de etapa aberta continua valendo, e o fechamento passa pelas regras do moveStage", async () => {
    const criada = await service.create(tenantOf(org, admin), admin.email, {
      name: "Nasce aberta",
      companyId,
      pipelineId,
      stageId: etapa.aberta,
    } as never);
    expect(criada.status).toBe("aberta");
    // Valor 0 e sem data: o fechamento como ganha é recusado pelas regras (D-GANHO-PERDA).
    await expect(
      service.moveStage(tenantOf(org, admin), admin.email, criada.id, { stageId: etapa.ganha }),
    ).rejects.toThrow(BadRequestException);
  });
});
