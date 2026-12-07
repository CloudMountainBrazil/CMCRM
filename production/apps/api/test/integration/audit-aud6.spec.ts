import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { PlatformOperationsModule } from "../../src/modules/platform-operations/platform-operations.module.js";
import { AuditEventService } from "../../src/modules/audit/audit-event.service.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import {
  closeTestDbConnections,
  limparContadoresDeLimite,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * AUD6 (03/12/2026) — correções da revisão de segurança do AUD5:
 *  (3) as ações de `platform-operations` gravam o rastro ANTES de agir, e sem rastro a ação não acontece;
 *  (4) `POST /auth/refresh` tem teto, então reuso de token antigo (e senha errada no login) não enchem
 *      o `audit_log` de um tenant sem limite.
 */
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

describe("AUD6: platform-operations fail-closed e teto do audit de auth", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let app: NestFastifyApplication;
  const senha = "Senha-Local-Da-Auditoria-6#2026";

  const linhas = (action: string) =>
    getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("action", "=", action)
      .execute();

  beforeEach(async () => {
    await limparContadoresDeLimite();
  });

  beforeAll(async () => {
    org = await createSyntheticOrg("aud6");
    admin = await createSyntheticUser(org, "admin@aud6.test", "org_admin");
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: await hashPassword(senha) })
      .where("id", "=", admin.id)
      .execute();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DbModule,
        AuthModule,
        IdentityModule,
        PlatformOperationsModule,
      ],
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

  it("(3) se o registro de auditoria falha, a troca de credencial NÃO acontece (fail-closed)", async () => {
    await getMigratorDb().deleteFrom("platform_cmsaas_credential").execute();
    const auditoria = app.get(AuditEventService);
    const espiao = vi.spyOn(auditoria, "registrar").mockRejectedValueOnce(new Error("ledger fora"));
    const res = await request(app.getHttpServer())
      .put("/platform-operations/credential")
      .send({ apiKey: "chave-cmsaas-aud6-nao-pode-gravar-123" });
    expect(res.status).toBe(500);
    expect(espiao).toHaveBeenCalledTimes(1);
    const guardadas = await getMigratorDb()
      .selectFrom("platform_cmsaas_credential")
      .selectAll()
      .execute();
    expect(guardadas).toHaveLength(0);
    espiao.mockRestore();
  });

  it("(3) o registro é gravado ANTES da ação: a ação só roda depois de registrar", async () => {
    const auditoria = app.get(AuditEventService);
    const ordem: string[] = [];
    const original = auditoria.registrar.bind(auditoria);
    const espiao = vi.spyOn(auditoria, "registrar").mockImplementation(async (...args) => {
      await original(...args);
      const [linha] = await getMigratorDb()
        .selectFrom("platform_cmsaas_credential")
        .selectAll()
        .execute();
      ordem.push(linha ? "credencial-ja-existia" : "credencial-ainda-nao");
    });
    await request(app.getHttpServer())
      .put("/platform-operations/credential")
      .send({ apiKey: "chave-cmsaas-aud6-ordem-456" })
      .expect(200);
    espiao.mockRestore();
    expect(ordem).toEqual(["credencial-ainda-nao"]);
    expect(await linhas("platform.credential.updated")).toHaveLength(1);
  });

  it("(4) reuso repetido de refresh já rotacionado: no máximo 5 linhas, depois 429", async () => {
    const a = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: admin.email, senha })
      .expect(200);
    await request(app.getHttpServer())
      .post("/auth/refresh")
      .send({ refreshToken: a.body.refreshToken })
      .expect(200);
    const status: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const r = await request(app.getHttpServer())
        .post("/auth/refresh")
        .send({ refreshToken: a.body.refreshToken });
      status.push(r.status);
    }
    expect(status.filter((s) => s === 429).length).toBeGreaterThanOrEqual(3);
    // 1 apresentação do rotate (200) + 4 reusos antes do teto de 5 por token = no máximo 4 linhas.
    expect((await linhas("auth.local.refresh_reuse_detected")).length).toBeLessThanOrEqual(5);
  });

  it("(4) senha errada repetida: login_failed para no teto do e-mail e o resto vira 429", async () => {
    const antes = (await linhas("auth.local.login_failed")).length;
    const status: number[] = [];
    for (let i = 0; i < 14; i += 1) {
      const r = await request(app.getHttpServer())
        .post("/auth/login")
        .send({ email: admin.email, senha: "errada-aud6" });
      status.push(r.status);
    }
    expect(status).toContain(429);
    // CRM-D: o limitador de falhas (5 por conta em 15 min) é o teto do ledger.
    expect((await linhas("auth.local.login_failed")).length - antes).toBeLessThanOrEqual(5);
  });
});
