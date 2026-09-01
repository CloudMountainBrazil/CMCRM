import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PlatformOperationsModule } from "../../src/modules/platform-operations/platform-operations.module.js";
import { closeTestDbConnections, getMigratorDb } from "../helpers/test-db.js";

/**
 * F6 do doc 17 — `GET /platform-operations/marca-publica`, a rota que devolve o "Licensed to" da
 * tela de entrada.
 *
 * É a ÚNICA rota deste controller sem autenticação, e por isso ela é testada com os guards REAIS
 * (nenhum `overrideGuard` aqui): a prova de que é pública tem de vir da aplicação montada como ela
 * roda, não de uma versão do módulo com o guard desligado. O mesmo teste prova a fronteira do
 * outro lado — `GET /platform-operations/status`, no mesmo controller, continua devolvendo 401 sem
 * token.
 *
 * Os dois caminhos de dado importam igualmente:
 *
 *   - **sem marca**: instalação nova, heartbeat que ainda não rodou — a linha `singleton` nem
 *     existe. A resposta é um shape explícito (`temMarca: false`), nunca `null` nem 404: a tela de
 *     login não pode ter um ramo de erro só porque a instalação é nova;
 *   - **com marca**: nome e logo do cliente, e MAIS NADA. O teste lista as chaves da resposta de
 *     propósito — o risco real de uma rota pública que lê um snapshot rico é alguém trocar a
 *     consulta por um `selectAll()` no futuro e vazar plano, módulos e estado da licença sem que
 *     nenhum teste reclame.
 *
 * `platform_installation_status` é um SINGLETON (`id = 'singleton'`, sem escopo de tenant),
 * compartilhado com `platform-operations.spec.ts` e `billing.spec.ts` — cada arquivo limpa a
 * própria linha em `afterEach`.
 */
const LOGO_VALIDO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function deleteSingletonHeartbeatRow(): Promise<void> {
  await getMigratorDb()
    .deleteFrom("platform_installation_status")
    .where("id", "=", "singleton")
    .execute();
}

async function gravarSnapshot(campos: {
  customer_name?: string | null;
  customer_logo_base64?: string | null;
}): Promise<void> {
  await getMigratorDb()
    .insertInto("platform_installation_status")
    .values({
      id: "singleton",
      installation_id: "inst-f6-marca-publica",
      customer_name: campos.customer_name ?? null,
      customer_logo_base64: campos.customer_logo_base64 ?? null,
      license_status: "ativo",
      block_mode: "nenhum",
      modules: JSON.stringify(["crm", "ia_kb"]),
      plan_name: "Profissional",
      license_verified: true,
      last_heartbeat_at: new Date().toISOString(),
      last_heartbeat_ok: true,
    })
    .execute();
}

describe("F6: marca pública da instalação (Licensed to) — rota sem autenticação", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, PlatformOperationsModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    await deleteSingletonHeartbeatRow();
  });

  afterAll(async () => {
    await app.close();
    await closeTestDbConnections();
  });

  it("sem marca (linha ausente): 200 com o shape explícito de 'não há marca', sem token nenhum", async () => {
    const res = await request(app.getHttpServer())
      .get("/platform-operations/marca-publica")
      .expect(200);

    expect(res.body).toEqual({ temMarca: false, nome: null, logoBase64: null });
  });

  it("com marca: devolve nome e logo — e SÓ isso (nada do resto do snapshot)", async () => {
    await gravarSnapshot({
      customer_name: "  Prefeitura de Teste  ",
      customer_logo_base64: LOGO_VALIDO,
    });

    const res = await request(app.getHttpServer())
      .get("/platform-operations/marca-publica")
      .expect(200);

    expect(res.body.temMarca).toBe(true);
    // O nome sai aparado: o valor vem do CMSaaS e não é a tela que deve consertar espaço em branco.
    expect(res.body.nome).toBe("Prefeitura de Teste");
    expect(res.body.logoBase64).toBe(LOGO_VALIDO);
    expect(Object.keys(res.body).sort()).toEqual(["logoBase64", "nome", "temMarca"]);
    const cru = JSON.stringify(res.body);
    for (const vazamento of [
      "inst-f6-marca-publica",
      "license_status",
      "plan_name",
      "Profissional",
      "ia_kb",
      "block_mode",
      "last_heartbeat",
    ]) {
      expect(cru).not.toContain(vazamento);
    }
  });

  it("logo fora do formato aceito (URL em vez de data:) não sai; o nome continua saindo", async () => {
    await gravarSnapshot({
      customer_name: "Cliente Sem Logo Válido",
      customer_logo_base64: "https://exemplo.invalid/logo.png",
    });

    const res = await request(app.getHttpServer())
      .get("/platform-operations/marca-publica")
      .expect(200);

    expect(res.body).toEqual({
      temMarca: true,
      nome: "Cliente Sem Logo Válido",
      logoBase64: null,
    });
  });

  it("nome vazio no snapshot vale como 'não há marca' — logo sozinho não vira bloco na tela", async () => {
    await gravarSnapshot({ customer_name: "   ", customer_logo_base64: LOGO_VALIDO });

    const res = await request(app.getHttpServer())
      .get("/platform-operations/marca-publica")
      .expect(200);

    expect(res.body).toEqual({ temMarca: false, nome: null, logoBase64: null });
  });

  it("a rota irmã do mesmo controller continua exigindo sessão (a fronteira não foi aberta por tabela inteira)", async () => {
    await request(app.getHttpServer()).get("/platform-operations/status").expect(401);
  });
});
