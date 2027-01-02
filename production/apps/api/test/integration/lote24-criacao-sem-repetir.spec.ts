import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { LeadsModule } from "../../src/modules/leads/leads.module.js";
import { CriacaoSemRepetirInterceptor } from "../../src/modules/shared/criacao-sem-repetir.interceptor.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMCRM-LOTE24: a repetição de uma criação (segundo clique, tela antiga, resposta perdida) é
 * reconhecida no servidor pela chave da tela; dois registros iguais de propósito continuam valendo.
 */
describe("LOTE24: criação não se repete", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let app: NestFastifyApplication;

  const subir = async () => {
    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        LeadsModule,
      ],
      providers: [{ provide: APP_INTERCEPTOR, useClass: CriacaoSemRepetirInterceptor }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.tenantContext = { organizationId: org.id, userId: admin.id, actorUserId: admin.id };
          req.authClaims = { email: admin.email, sub: admin.id };
          return true;
        },
      })
      .compile();
    const nova = ref.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    nova.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await nova.init();
    await nova.getHttpAdapter().getInstance().ready();
    return nova;
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("lote24-criacao");
    admin = await createSyntheticUser(org, `admin@${org.slug}.test`, "org_admin");
    app = await subir();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const criar = (chave: string | null, contato: string) => {
    const r = request(app.getHttpServer()).post("/leads");
    if (chave) r.set("Idempotency-Key", chave);
    return r.send({ origin: "manual", channelHandle: "ficticio", contactName: contato });
  };
  const quantos = async (contato: string) =>
    (
      await getMigratorDb()
        .selectFrom("leads")
        .select("id")
        .where("organization_id", "=", org.id)
        .where("contact_name", "=", contato)
        .execute()
    ).length;

  it("o módulo da API registra o ponto único", () => {
    const provedores = Reflect.getMetadata("providers", AppModule) as Array<{ useClass?: unknown }>;
    expect(provedores.some((p) => p.useClass === CriacaoSemRepetirInterceptor)).toBe(true);
  });

  it("ao mesmo tempo e depois da resposta, a mesma chave grava um só e devolve o mesmo", async () => {
    const chave = randomUUID();
    const juntos = await Promise.all([criar(chave, "Ana 24"), criar(chave, "Ana 24")]);
    const depois = await criar(chave, "Ana 24");
    expect([...juntos, depois].map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set([...juntos, depois].map((r) => r.body.id)).size).toBe(1);
    expect(depois.body.contactName).toBe("Ana 24");
    expect(await quantos("Ana 24")).toBe(1);
  });

  it("dois iguais de propósito (outra chave) e sem chave são gravados", async () => {
    await criar(randomUUID(), "Bia 24");
    await criar(randomUUID(), "Bia 24");
    await criar(null, "Bia 24");
    expect(await quantos("Bia 24")).toBe(3);
  });

  it("a API reiniciada ainda reconhece, devolvendo só as referências; o banco não guarda nome", async () => {
    const chave = randomUUID();
    const primeiro = await criar(chave, "Caio 24");
    await app.close();
    app = await subir();
    const repetido = await criar(chave, "Caio 24");
    expect(repetido.status).toBe(201);
    expect(repetido.body.id).toBe(primeiro.body.id);
    expect(await quantos("Caio 24")).toBe(1);
    const { rows } = await sql<{ tudo: string }>`
      select coalesce(string_agg(c::text, ' '), '') as tudo from chaves_de_criacao c`.execute(
      getMigratorDb(),
    );
    expect(rows[0]!.tudo).toContain(primeiro.body.id);
    expect(rows[0]!.tudo).not.toContain("Caio");
  });

  it("pedido recusado libera a chave; chave malfeita é recusada sem gravar", async () => {
    const chave = randomUUID();
    const ruim = await request(app.getHttpServer())
      .post("/leads")
      .set("Idempotency-Key", chave)
      .send({ origin: "manual" });
    expect(ruim.status).toBe(400);
    expect((await criar(chave, "Duda 24")).status).toBe(201);
    expect((await criar("nao-e-chave", "Eva 24")).status).toBe(400);
    expect(await quantos("Eva 24")).toBe(0);
  });
});
