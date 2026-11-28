import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * AUD-CMCRM-002 — o editor generico (`PATCH /opportunities/:id`) NAO reatribui o dono
 * (docs/05-DECISOES.md). A reatribuicao vai pela fila (`PATCH /opportunities/sem-dono/:id/dono`),
 * que exige `perfilPodeAtribuir`. Antes da correcao, qualquer perfil com escrita de negocio
 * (ex.: pre-vendas vinculado) trocava o dono pelo PATCH generico.
 */
describe("AUD-CMCRM-002: PATCH /opportunities/:id nao troca o dono", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let ator: SyntheticUser;
  let admin: SyntheticUser;
  let dono: SyntheticUser;
  let alvo: SyntheticUser;
  let companyId: string;
  let stage: Awaited<ReturnType<typeof createSyntheticPipelineStage>>;
  const auth = { current: null as unknown as SyntheticUser };

  beforeAll(async () => {
    org = await createSyntheticOrg("aud-cmcrm-002");
    admin = await createSyntheticUser(org, "admin@aud002.test", "org_admin");
    ator = await createSyntheticUser(org, "presales@aud002.test", "member");
    await assignProfileBySlug(org, ator.id, "pre-vendas");
    dono = await createSyntheticUser(org, "dono@aud002.test", "member");
    alvo = await createSyntheticUser(org, "alvo@aud002.test", "member");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa AUD-002");
    auth.current = ator;

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          const u = auth.current;
          req.tenantContext = { organizationId: org.id, userId: u.id, actorUserId: u.id };
          req.authClaims = { email: u.email, sub: u.id };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function oportunidadeVinculada(nome: string, ownerId: string | null) {
    const id = await createSyntheticOpportunity(org, companyId, stage, nome);
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: ownerId, presales_user_id: ator.id })
      .where("id", "=", id)
      .execute();
    return id;
  }
  async function donoDe(id: string) {
    const r = await getMigratorDb()
      .selectFrom("opportunities")
      .select("owner_user_id")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return r.owner_user_id;
  }

  it("o pre-vendas vinculado edita os campos permitidos", async () => {
    auth.current = ator;
    const id = await oportunidadeVinculada("Edicao permitida", dono.id);
    const res = await request(app.getHttpServer())
      .patch(`/opportunities/${id}`)
      .send({ name: "Nome novo", value: 123000 });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Nome novo");
    expect(await donoDe(id)).toBe(dono.id);
  });

  it("PATCH com ownerUserId devolve 400 claro e o dono nao muda", async () => {
    auth.current = ator;
    const id = await oportunidadeVinculada("Troca recusada", dono.id);
    const res = await request(app.getHttpServer())
      .patch(`/opportunities/${id}`)
      .send({ name: "x", ownerUserId: alvo.id });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain("fila de atribuição");
    expect(await donoDe(id)).toBe(dono.id);

    const nulo = await request(app.getHttpServer())
      .patch(`/opportunities/${id}`)
      .send({ ownerUserId: null });
    expect(nulo.status).toBe(400);
    expect(await donoDe(id)).toBe(dono.id);
  });

  it("a fila continua atribuindo oportunidade sem dono (perfil que pode atribuir)", async () => {
    auth.current = admin;
    const id = await oportunidadeVinculada("Fila sem dono", null);
    const res = await request(app.getHttpServer())
      .patch(`/opportunities/sem-dono/${id}/dono`)
      .send({ ownerUserId: alvo.id });
    expect(res.status).toBe(200);
    expect(await donoDe(id)).toBe(alvo.id);
  });
});
