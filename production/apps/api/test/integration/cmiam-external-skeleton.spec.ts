import { APP_GUARD } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { GlobalRateLimitGuard } from "../../src/modules/shared/global-rate-limit.guard.js";
import { closeTestDbConnections } from "../helpers/test-db.js";

/**
 * F3 do CMIaM, onda 1 — o esqueleto de `/api/external/cmiam`. Sem verificador de JWS de máquina
 * (vem do SDK na onda seguinte), TODO pedido responde 404 `NOT_FOUND` no envelope do contrato, e
 * a recusa do limite (429) também sai no envelope, com `Retry-After`.
 */
describe("/api/external/cmiam: 404 no envelope do contrato enquanto não há verificador", () => {
  let app: NestFastifyApplication;
  const limiteAnterior = process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE;

  beforeAll(async () => {
    process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE = "6";
    const moduleRef = await Test.createTestingModule({
      imports: [DbModule, CmiamIntegrationModule],
      providers: [{ provide: APP_GUARD, useClass: GlobalRateLimitGuard }],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), {
      rawBody: true,
    });
    app.setGlobalPrefix("api");
    // O filtro global REAL (com logger de mentira): é ele que responde ao que acontece antes da rota.
    const logger = { setContext: () => undefined, error: () => undefined, warn: () => undefined };
    app.useGlobalFilters(new AllExceptionsFilter(logger as never));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    if (limiteAnterior === undefined) delete process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE;
    else process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE = limiteAnterior;
    await app.close();
    await closeTestDbConnections();
  });

  const ENVELOPE_404 = {
    contract_version: "1",
    request_jti: null,
    error: { code: "NOT_FOUND", message: "Rota inexistente.", retryable: false, details: {} },
  };

  it("GET, POST com JSON e a raiz respondem 404 NOT_FOUND no envelope", async () => {
    const get = await app.inject({ method: "GET", url: "/api/external/cmiam/meta" });
    expect(get.statusCode).toBe(404);
    expect(get.headers["content-type"]).toContain("application/json");
    expect(get.json()).toEqual(ENVELOPE_404);

    const post = await app.inject({
      method: "POST",
      url: "/api/external/cmiam/users/provision",
      headers: { authorization: "Bearer qualquer.coisa.aqui", "content-type": "application/json" },
      payload: JSON.stringify({ idempotency_key: "x".repeat(20), items: [] }),
    });
    expect(post.statusCode).toBe(404);
    expect(post.json()).toEqual(ENVELOPE_404);

    const raiz = await app.inject({ method: "POST", url: "/api/external/cmiam", payload: {} });
    expect(raiz.statusCode).toBe(404);
    expect(raiz.json()).toEqual(ENVELOPE_404);
  });

  it("não ecoa o que veio no pedido (corpo, query, Authorization)", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/external/cmiam/users/provision?segredo=QUERY-SEGREDA",
      headers: { authorization: "Bearer TOKEN-SEGREDO", "content-type": "application/json" },
      payload: JSON.stringify({ email: "CORPO-SEGREDO@x.test" }),
    });
    expect(r.statusCode).toBe(404);
    for (const trecho of ["QUERY-SEGREDA", "TOKEN-SEGREDO", "CORPO-SEGREDO"]) {
      expect(r.body).not.toContain(trecho);
    }
  });

  it("corpo que não é JSON válido e form-urlencoded também respondem no envelope", async () => {
    const ruim = await app.inject({
      method: "POST",
      url: "/api/external/cmiam/users/provision",
      headers: { "content-type": "application/json" },
      payload: "{isso não é json",
    });
    expect(ruim.headers["content-type"]).toContain("application/json");
    expect(ruim.json()).toHaveProperty("error.code");
    expect(ruim.json()).toHaveProperty("contract_version", "1");

    const form = await app.inject({
      method: "POST",
      url: "/api/external/cmiam/users/provision",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "a=b",
    });
    expect(form.json()).toHaveProperty("error.code");
  });

  it("limite próprio: o 429 sai no envelope RATE_LIMITED com Retry-After", async () => {
    // 4 pedidos já foram consumidos acima neste IP; o limite do teste é 6 por janela.
    const respostas = [];
    for (let i = 0; i < 6; i += 1) {
      respostas.push(await app.inject({ method: "GET", url: "/api/external/cmiam/meta" }));
    }
    const limitada = respostas.find((r) => r.statusCode === 429);
    expect(limitada, "algum pedido precisa ter batido no limite").toBeDefined();
    expect(limitada!.json()).toEqual({
      contract_version: "1",
      request_jti: null,
      error: {
        code: "RATE_LIMITED",
        message: "Limite de requisições excedido.",
        retryable: true,
        details: {},
      },
    });
    expect(Number(limitada!.headers["retry-after"])).toBeGreaterThan(0);
  });
});
