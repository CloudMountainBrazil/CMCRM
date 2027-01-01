import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PlatformOperationsModule } from "../../src/modules/platform-operations/platform-operations.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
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
 * Doc 18 §2 Fase 1, item 1 — `platform-operations` (configuração de instalação/heartbeat)
 * era um dos 4 módulos sem NENHUM teste de integração. Superfície HTTP é um único endpoint de
 * leitura (`GET /status`) sem guard de autorização fina além de `JwtAuthGuard` — a tabela
 * `platform_installation_status` não tem `organization_id`/RLS de propósito (1 organização
 * por instalação, comentário do próprio serviço). Por isso o "caminho de negação" real aqui
 * não é uma capacidade recusada, e sim a fronteira de AUTENTICAÇÃO em si (real, não
 * sobrescrita) e a honestidade sobre dado ausente (§1.2 princípio 5 do doc 18): sem heartbeat
 * nenhum ainda rodado, o endpoint devolve `null`, nunca inventa um snapshot.
 *
 * `platform_installation_status` é literalmente um SINGLETON (`id = 'singleton'`, sem escopo
 * de tenant) — compartilhado por QUALQUER teste que rode no mesmo banco (ex.
 * `billing.spec.ts`, que também lê esta tabela via `getIaKbBillingSnapshot`). Cada teste limpa
 * a própria linha em `afterEach` para nunca vazar estado para outro arquivo de spec.
 */
function overrideAuthAs(user: SyntheticUser, org: SyntheticOrg) {
  return {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
      req.authClaims = { email: user.email, sub: user.id };
      return true;
    },
  };
}

async function deleteSingletonHeartbeatRow(): Promise<void> {
  await getMigratorDb()
    .deleteFrom("platform_installation_status")
    .where("id", "=", "singleton")
    .execute();
}

describe("platform-operations: status real de instalação/heartbeat (Supertest)", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let authenticatedApp: NestFastifyApplication;
  let realAuthApp: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase01-platform-operations");
    user = await createSyntheticUser(org, "user@platform-operations.test", "member");

    const authedModuleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, PlatformOperationsModule],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(overrideAuthAs(user, org))
      .compile();
    authenticatedApp = authedModuleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await authenticatedApp.init();
    await authenticatedApp.getHttpAdapter().getInstance().ready();

    // Segunda app com o JwtAuthGuard REAL (não sobrescrito) — só para provar que o endpoint
    // não é público. `KEYCLOAK_*` dummy do test/setup.ts basta: a requisição sem header nem
    // chega a chamar `KeycloakJwtService.verify` (o guard recusa antes, por header ausente).
    const realAuthModuleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, PlatformOperationsModule],
    }).compile();
    realAuthApp = realAuthModuleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await realAuthApp.init();
    await realAuthApp.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    await deleteSingletonHeartbeatRow();
  });

  afterAll(async () => {
    await authenticatedApp.close();
    await realAuthApp.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("sem Authorization: Bearer, recebe 401 real — endpoint não é público (JwtAuthGuard de verdade, não sobrescrito)", async () => {
    await request(realAuthApp.getHttpServer()).get("/platform-operations/status").expect(401);
  });

  it("sem heartbeat nenhum ainda rodado: devolve null, nunca inventa um snapshot (honestidade sobre dado ausente)", async () => {
    const res = await request(authenticatedApp.getHttpServer())
      .get("/platform-operations/status")
      .expect(200);
    expect(res.body).toBeNull();
  });

  it("com heartbeat real persistido pela Activity do worker: devolve o snapshot real (caminho principal)", async () => {
    await getMigratorDb()
      .insertInto("platform_installation_status")
      .values({
        id: "singleton",
        installation_id: "inst-doc18-fase1",
        customer_name: "CMCRM Teste Fase 1",
        customer_city: "São Paulo",
        customer_state: "SP",
        license_status: "ativo",
        block_mode: "nenhum",
        modules: JSON.stringify(["crm", "ia_kb"]),
        plan_name: "Profissional",
        license_verified: true,
        last_heartbeat_at: new Date().toISOString(),
        last_heartbeat_ok: true,
      })
      .execute();

    const res = await request(authenticatedApp.getHttpServer())
      .get("/platform-operations/status")
      .expect(200);
    expect(res.body.installation_id).toBe("inst-doc18-fase1");
    expect(res.body.customer_name).toBe("CMCRM Teste Fase 1");
    expect(res.body.license_status).toBe("ativo");
    expect(res.body.modules).toEqual(["crm", "ia_kb"]);
    expect(res.body.last_heartbeat_ok).toBe(true);
    // Datas convertidas para ISO — não o formato cru do driver Postgres.
    expect(() => new Date(res.body.last_heartbeat_at).toISOString()).not.toThrow();
  });

  it("QA 08/11/2026 (CMCRM-005/INT-007): licença vencida e não verificada nunca aparece como 'active' — deriva de license_verified + license_valid_until, não do literal gravado", async () => {
    await getMigratorDb()
      .insertInto("platform_installation_status")
      .values({
        id: "singleton",
        installation_id: "inst-cmcrm-005",
        customer_name: "CMCRM Teste QA F1",
        // Snapshot representando o defeito real: o literal gravado é "active" (último valor
        // verificado, de antes da licença vencer/parar de verificar) e NUNCA foi reescrito,
        // porque `runCmsaasHeartbeat` só atualiza o snapshot quando a assinatura verifica.
        license_status: "active",
        block_mode: "nenhum",
        modules: JSON.stringify(["crm"]),
        plan_name: "Profissional",
        license_verified: false,
        license_valid_until: new Date("2026-09-25T00:00:00Z").toISOString(),
        last_heartbeat_at: new Date().toISOString(),
        last_heartbeat_ok: true,
      })
      .execute();

    const res = await request(authenticatedApp.getHttpServer())
      .get("/platform-operations/status")
      .expect(200);
    expect(res.body.license_verified).toBe(false);
    expect(res.body.license_status).not.toBe("active");
    expect(res.body.license_status).toBe("nao_verificada");
  });

  it("LOTE9: mensagem que não conferiu fica guardada, mas sem o texto nem as datas dela", async () => {
    const tabela = () => getMigratorDb().deleteFrom("platform_messages").execute();
    await tabela();
    await getMigratorDb()
      .insertInto("platform_messages")
      .values(
        [false, true].map((ok) => ({
          id: randomUUID(),
          cmsaas_message_id: `lote9-${String(ok)}`,
          audience: "all_users",
          body: ok ? "texto conferido" : "texto de origem duvidosa",
          expires_at: "2099-01-01T00:00:00.000Z",
          signature_ok: ok,
        })),
      )
      .execute();
    try {
      const res = await request(authenticatedApp.getHttpServer())
        .get("/platform-operations/messages")
        .expect(200);
      expect(JSON.stringify(res.body)).not.toContain("duvidosa");
      const porVeredito = (ok: boolean) =>
        (res.body as { signatureOk: boolean; body: string; expiresAt: string | null }[]).find(
          (m) => m.signatureOk === ok,
        );
      expect(porVeredito(false)?.expiresAt).toBeNull();
      expect(porVeredito(true)?.body).toBe("texto conferido");
    } finally {
      await tabela();
    }
  });

  it("LOTE15: o que veio sem a assinatura exigida sai no status, item por item", async () => {
    await getMigratorDb()
      .insertInto("platform_installation_status")
      .values({
        id: "singleton",
        cmsaas_unsigned: JSON.stringify({
          comandos: { motivo: "ausente", em: new Date().toISOString() },
        }),
      })
      .execute();
    const resposta = await request(authenticatedApp.getHttpServer())
      .get("/platform-operations/status")
      .expect(200);
    expect(resposta.body.cmsaas_unsigned).toEqual([{ item: "comandos", reason: "ausente" }]);
  });
});
