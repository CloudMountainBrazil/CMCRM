import fastifyHelmet from "@fastify/helmet";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HealthModule } from "../../src/modules/health/health.module.js";
import { SECURITY_HEADERS_OPTIONS } from "../../src/security-headers.config.js";

/**
 * Regressão de CMCRM-P3-004 (Fase 3, segurança — Alto): a API não emitia NENHUM header de
 * segurança (confirmado por probe real contra `/api/health` durante a revisão) — combinado
 * com token OIDC em `sessionStorage` e HTML de e-mail externo renderizado no frontend, isso
 * removia qualquer defesa em profundidade contra um bypass de sanitização. Registra
 * `@fastify/helmet` no mesmo módulo mínimo (`HealthModule`) e com a MESMA config de
 * `main.ts` — replicar a config aqui em vez de importar `AppModule` inteiro (que puxaria
 * ~35 módulos com dependência externa real, mesma decisão D8 da Fase 2 para os testes de
 * integração de `approvals`).
 */
describe("headers de segurança HTTP (@fastify/helmet)", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [HealthModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // Achado da revisão adversarial (Fase 3): usa a MESMA config exportada de `main.ts`
    // (não uma cópia local) -- se alguém remover/alterar o helmet no bootstrap real, este
    // teste também muda de comportamento, em vez de continuar verde por rodar em paralelo.
    await app.register(fastifyHelmet, SECURITY_HEADERS_OPTIONS);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("resposta inclui X-Content-Type-Options: nosniff", async () => {
    const res = await request(app.getHttpServer()).get("/health").expect(200);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("resposta inclui X-Frame-Options (proteção contra clickjacking)", async () => {
    const res = await request(app.getHttpServer()).get("/health").expect(200);
    expect(res.headers["x-frame-options"]).toBeDefined();
  });

  it("resposta não expõe X-Powered-By", async () => {
    const res = await request(app.getHttpServer()).get("/health").expect(200);
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});
