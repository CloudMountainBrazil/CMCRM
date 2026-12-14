import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { DbModule } from "../../src/db/db.module.js";
import { AuditModule } from "../../src/modules/audit/audit.module.js";
import { AuditService } from "../../src/modules/audit/audit.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** CRM-CADEIA — `AuditService.verifyChain` (rota `GET /audit-log/chain/verify`, só Administrador). */
describe("AuditService.verifyChain", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let service: AuditService;

  beforeAll(async () => {
    org = await createSyntheticOrg("cadeia-verify");
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuditModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(AuditService);
  }, 30000);
  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("cadeia íntegra: ok, com a âncora (headHash) e as contagens", async () => {
    const admin = await createSyntheticUser(org, "admin@cadeia-verify.test", "org_admin");
    await createSyntheticCompany(org, "Empresa da cadeia (teste)", {});
    const r = await service.verifyChain(tenantOf(org, admin));
    expect(r.ok).toBe(true);
    expect(r.checked).toBeGreaterThanOrEqual(2);
    expect(r.headSeq).toBe(r.checked);
    expect(r.headHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.firstBrokenSeq).toBeNull();
    expect(r.removedByRetention).toBe(0);
  });

  it("registro adulterado por quem tem a conta dona: ok=false e aponta a sequência", async () => {
    const admin = await createSyntheticUser(org, "admin2@cadeia-verify.test", "org_admin");
    // desliga a guarda e religa NA MESMA TRANSAÇÃO: nenhuma outra sessão a vê desligada
    await getMigratorDb()
      .transaction()
      .execute(async (trx) => {
        await sql`alter table audit_log disable trigger audit_log_guard_update`.execute(trx);
        await sql`update audit_log set action = 'adulterada'
                  where id = (select id from audit_log where organization_id = ${org.id} order by chain_seq limit 1)`.execute(
          trx,
        );
        await sql`alter table audit_log enable trigger audit_log_guard_update`.execute(trx);
      });
    const r = await service.verifyChain(tenantOf(org, admin));
    expect(r.ok).toBe(false);
    expect(r.firstBrokenSeq).toBe(1);
    expect(r.reason).toMatch(/conteudo/);
  });
});
