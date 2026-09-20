import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createDb, createPool } from "db";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { HealthModule } from "../../src/modules/health/health.module.js";
import { KYSELY_DB } from "../../src/db/db.module.js";

/**
 * Bloqueador 6 da auditoria comercial do CMCRM: o único `/health` que existia era liveness
 * puro (12 linhas, não toca nada) e a sonda do Prometheus o tratava como prova de produto
 * no ar — na auditoria a API respondia `ok:true` com toda rota de dado morrendo de
 * ECONNREFUSED no banco. Este teste cobre o `/health/readiness` novo: as duas dependências
 * obrigatórias (Postgres real via `DbModule`, Temporal real via `@temporalio/client`) e a
 * falha PROVOCADA aponta o verificador para um endereço morto — NUNCA para os containers
 * dedicados da auditoria (fora do escopo).
 */
describe("GET /health/readiness — sonda honesta (não confunde liveness com produto no ar)", () => {
  it("Postgres e Temporal de pé: 200, corpo confirma os dois", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), HealthModule],
    }).compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    try {
      const res = await request(app.getHttpServer()).get("/health/readiness").expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.dependencies.postgres.ok).toBe(true);
      expect(res.body.dependencies.temporal.ok).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("liveness não muda: /health continua {ok:true} sem tocar dependência nenhuma", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), HealthModule],
    }).compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    try {
      const res = await request(app.getHttpServer()).get("/health").expect(200);
      expect(res.body).toMatchObject({ ok: true, service: "cmcrm-api" });
      expect(res.body.dependencies).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  describe("Postgres fora (endereço morto provocado no teste, nunca o container dedicado)", () => {
    let app: NestFastifyApplication;
    const deadPool = createPool("postgresql://sonda:sonda@127.0.0.1:1/inexistente", 1);

    afterAll(async () => {
      await app?.close();
      await deadPool.end();
    });

    it("503, corpo nomeia postgres como caído e não vaza host/porta/credencial", async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [ConfigModule.forRoot({ isGlobal: true }), HealthModule],
      })
        .overrideProvider(KYSELY_DB)
        .useValue(createDb(deadPool))
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();

      const res = await request(app.getHttpServer()).get("/health/readiness").expect(503);
      expect(res.body.ok).toBe(false);
      expect(res.body.dependencies.postgres.ok).toBe(false);
      expect(res.body.dependencies.postgres.detail).toBeTruthy();

      // Só o trecho de dependências — o corpo inteiro tem `timestamp` ISO, que também casa
      // com `:\d{2,5}` e daria falso positivo de vazamento onde não há nenhum.
      const rawDependencies = JSON.stringify(res.body.dependencies);
      expect(rawDependencies).not.toMatch(/127\.0\.0\.1|sonda:sonda|postgresql:\/\/|:\d{2,5}\b/);
    });
  });
});
