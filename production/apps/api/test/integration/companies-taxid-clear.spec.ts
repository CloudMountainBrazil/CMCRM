import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-CNPJ: apagar o CNPJ na ficha (empresa ARQUIVADA inclusive) tem de LIMPAR `tax_id` e
 * `cnpj_root` (`null`) — gravar `""` deixava o valor "não nulo" e o CNPJ ficava preso (o 409 de
 * CNPJ repetido, correto, continua valendo para quem tenta reusá-lo). Campo obrigatório vazio é
 * 400 com mensagem, nunca 200 silencioso nem 500.
 */
const CNPJ = "33.000.167/0001-01";

describe("PATCH /companies/:id — apagar CNPJ (CRM-CNPJ)", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let app: NestFastifyApplication;
  const http = () => request(app.getHttpAdapter().getInstance().server);
  const guard = {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
      req.authClaims = { email: user.email, sub: user.id };
      return true;
    },
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("cnpj-clear");
    user = await createSyntheticUser(org, "admin@cnpj.cmcrm", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(guard)
      .overrideProvider(CnpjEnrichmentService)
      .useValue({ tryEnrich: async () => null })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(
      new AllExceptionsFilter({ setContext: vi.fn(), error: vi.fn(), warn: vi.fn() } as never),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const linha = async (id: string) =>
    getMigratorDb()
      .selectFrom("companies")
      .select(["tax_id as taxId", "cnpj_root as cnpjRoot", "archived_at as archivedAt"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  async function empresaArquivadaComCnpj(nome: string) {
    const id = await createSyntheticCompany(org, nome, { taxId: CNPJ });
    await getMigratorDb()
      .updateTable("companies")
      .set({ cnpj_root: "33000167", archived_at: new Date().toISOString() })
      .where("id", "=", id)
      .execute();
    return id;
  }

  it('(a) PATCH com CNPJ "" numa empresa arquivada: tax_id e cnpj_root nulos, e o GET mostra vazio', async () => {
    const id = await empresaArquivadaComCnpj("Arquivada com CNPJ");
    const res = await http().patch(`/companies/${id}`).send({ taxId: "" });
    expect(res.status).toBe(200);
    expect(res.body.taxId).toBeNull();
    const depois = await linha(id);
    expect(depois.taxId).toBeNull();
    expect(depois.cnpjRoot).toBeNull();
    expect(depois.archivedAt).not.toBeNull();
    const get = await http().get(`/companies/${id}`);
    expect(get.status).toBe(200);
    expect(get.body.taxId).toBeNull();
  });

  it("(a2) PATCH com taxId null e só espaços também apagam; ausente não mexe", async () => {
    const id = await createSyntheticCompany(org, "Apaga por null", { taxId: "44.000.000/0001-00" });
    const semCampo = await http().patch(`/companies/${id}`).send({ sector: "TI" });
    expect(semCampo.status).toBe(200);
    expect((await linha(id)).taxId).toBe("44.000.000/0001-00");
    expect((await http().patch(`/companies/${id}`).send({ taxId: null })).status).toBe(200);
    expect((await linha(id)).taxId).toBeNull();
    const id2 = await createSyntheticCompany(org, "Apaga por espaços", {
      taxId: "55.000.000/0001-00",
    });
    expect((await http().patch(`/companies/${id2}`).send({ taxId: "   " })).status).toBe(200);
    expect((await linha(id2)).taxId).toBeNull();
  });

  it("(b) depois de apagar, POST de empresa nova com aquele CNPJ: 201 (e o 409 segue valendo para quem o tem)", async () => {
    const id = await empresaArquivadaComCnpj("Arquivada que libera");
    const preso = await http().post("/companies").send({ name: "Petrobras ao vivo", taxId: CNPJ });
    expect(preso.status).toBe(409);
    expect(preso.body.existingCompanyId).toBe(id);
    expect((await http().patch(`/companies/${id}`).send({ taxId: "" })).status).toBe(200);
    const criada = await http().post("/companies").send({ name: "Petrobras ao vivo", taxId: CNPJ });
    expect(criada.status).toBe(201);
    expect((await linha(criada.body.id)).taxId).toBe(CNPJ);
  });

  it("(c) campo obrigatório vazio na edição: 400 com mensagem (nome null/vazio), nunca 200/500", async () => {
    const id = await createSyntheticCompany(org, "Nome obrigatório", {});
    for (const name of [null, ""]) {
      const res = await http().patch(`/companies/${id}`).send({ name });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain("o nome da empresa não pode ficar vazio");
    }
  });
});
