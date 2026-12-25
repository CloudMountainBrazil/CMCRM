import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PlatformOperationsModule } from "../../src/modules/platform-operations/platform-operations.module.js";
import { PrivacyModule } from "../../src/modules/privacy/privacy.module.js";
import { PrivacyTemporalClientService } from "../../src/modules/privacy/privacy-temporal-client.service.js";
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
 * AUD5 (03/12/2026) — `POST /privacy/export` (o tenant inteiro) e `PUT /platform-operations/credential`
 * (tabela sem `organization_id`, fora do alcance do trigger) passam a deixar linha em `audit_log`:
 * quem (ator), onde (tenant), o quê (ação) e sobre quê (alvo) — sem a chave nem o corpo do pedido.
 */
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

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

describe("AUD5: export do tenant e credencial da plataforma deixam rastro", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("aud5-export");
    admin = await createSyntheticUser(org, "admin@aud5-export.test", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DbModule,
        PrivacyModule,
        PlatformOperationsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(overrideAuthAs(admin, org))
      // O arquivo é gerado pelo worker; aqui só interessa o pedido e o rastro dele.
      .overrideProvider(PrivacyTemporalClientService)
      .useValue({ startTenantExport: async () => undefined })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await getMigratorDb().deleteFrom("platform_cmsaas_credential").execute();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const linhas = (action: string) =>
    getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("action", "=", action)
      .execute();

  it("POST /privacy/export grava privacy.export com ator, tenant e alvo", async () => {
    const { body } = await request(app.getHttpServer()).post("/privacy/export").expect(201);
    const l = await linhas("privacy.export");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({
      actor_user_id: admin.id,
      organization_id: org.id,
      entity_table: "tenant_exports",
      entity_id: body.exportacao.id,
    });
  });

  it("PUT /platform-operations/credential grava platform.credential.updated sem a chave", async () => {
    const chave = "chave-cmsaas-que-nunca-pode-aparecer-123";
    await request(app.getHttpServer())
      .put("/platform-operations/credential")
      .send({ apiKey: chave })
      .expect(200);
    const l = await linhas("platform.credential.updated");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({
      actor_user_id: admin.id,
      entity_table: "platform_cmsaas_credential",
      entity_id: org.id,
    });
    expect(JSON.stringify(l[0]!.changes)).not.toContain(chave);
  });
});
