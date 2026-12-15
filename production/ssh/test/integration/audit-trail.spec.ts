import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditModule } from "../../src/modules/audit/audit.module.js";
import { DbModule } from "../../src/db/db.module.js";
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
 * Achado A02 (auditoria de prontidão comercial): `AuditService` tem 87 linhas e um único
 * método público, `list` — ele só LÊ. `audit_log` é escrita EXCLUSIVAMENTE pelo trigger de
 * banco `audit_log_capture()` (migration 0013, ampliado na 0015) — nenhum código de
 * aplicação chama o service para gravar. Testar o service isolado provaria quase nada; o que
 * tem peso jurídico (LGPD) é provar que o TRIGGER captura de verdade e que a trilha respeita
 * o isolamento por organização. `companies` está em `GENERIC_AUDIT_TABLES` (0013) e tem
 * helper sintético pronto (`createSyntheticCompany`) — por isso é a tabela usada aqui.
 *
 * Escrita via `getMigratorDb()` (role `cmcrm_migrator`, ignora RLS) — o trigger dispara
 * independente de RLS, e usar o pool de migração para o INSERT/UPDATE/DELETE evita depender
 * de um segundo tenant de contexto só para gravar. A LEITURA, que é onde o isolamento por
 * organização importa de verdade, passa pelo caminho real da aplicação: `GET /audit-log`
 * (`AuditController`/`AuditService.list`) contra o pool `cmcrm_app`, RLS-forçado (mesmo
 * padrão de `approvals.spec.ts`/`billing.spec.ts`).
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

async function bootAppAs(user: SyntheticUser, org: SyntheticOrg): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuditModule],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

interface AuditChanges {
  old: { name?: string } | null;
  new: { name?: string } | null;
}

describe("audit-trail: trigger de banco grava, service/rota lê, isolamento por organização (Supertest)", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let adminA: SyntheticUser;
  let adminB: SyntheticUser;
  let appA: NestFastifyApplication;
  let appB: NestFastifyApplication;

  beforeAll(async () => {
    orgA = await createSyntheticOrg("audit-a02-a");
    orgB = await createSyntheticOrg("audit-a02-b");
    adminA = await createSyntheticUser(orgA, "admin@audit-a02-a.test", "org_admin");
    adminB = await createSyntheticUser(orgB, "admin@audit-a02-b.test", "org_admin");
    appA = await bootAppAs(adminA, orgA);
    appB = await bootAppAs(adminB, orgB);
  });

  afterAll(async () => {
    await appA.close();
    await appB.close();
    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
    await closeTestDbConnections();
  });

  it("captura INSERT: criar uma company grava audit_log com action=insert e changes.new", async () => {
    const companyId = await createSyntheticCompany(orgA, "Empresa Trigger Insert (A02)");

    const rows = await getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("entity_table", "=", "companies")
      .where("entity_id", "=", companyId)
      .where("action", "=", "insert")
      .execute();

    expect(rows).toHaveLength(1);
    expect(rows[0].organization_id).toBe(orgA.id);
    const changes = rows[0].changes as AuditChanges;
    expect(changes.old).toBeNull();
    expect(changes.new?.name).toBe("Empresa Trigger Insert (A02)");
  });

  it("captura UPDATE: alterar o nome da company grava audit_log com o valor antigo e o novo em changes", async () => {
    const companyId = await createSyntheticCompany(orgA, "Empresa Trigger Update — nome original");
    await getMigratorDb()
      .updateTable("companies")
      .set({ name: "Empresa Trigger Update — nome alterado" })
      .where("id", "=", companyId)
      .execute();

    const rows = await getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("entity_table", "=", "companies")
      .where("entity_id", "=", companyId)
      .where("action", "=", "update")
      .execute();

    expect(rows).toHaveLength(1);
    expect(rows[0].entity_table).toBe("companies");
    expect(rows[0].entity_id).toBe(companyId);
    const changes = rows[0].changes as AuditChanges;
    expect(changes.old?.name).toBe("Empresa Trigger Update — nome original");
    expect(changes.new?.name).toBe("Empresa Trigger Update — nome alterado");
  });

  it("captura DELETE: apagar a company grava audit_log com o último estado em changes.old e changes.new nulo", async () => {
    const companyId = await createSyntheticCompany(orgA, "Empresa Trigger Delete (A02)");
    await getMigratorDb().deleteFrom("companies").where("id", "=", companyId).execute();

    const rows = await getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("entity_table", "=", "companies")
      .where("entity_id", "=", companyId)
      .where("action", "=", "delete")
      .execute();

    expect(rows).toHaveLength(1);
    const changes = rows[0].changes as AuditChanges;
    expect(changes.new).toBeNull();
    expect(changes.old?.name).toBe("Empresa Trigger Delete (A02)");
  });

  it("isolamento entre organizações: a org B não enxerga a trilha gravada pela org A", async () => {
    const companyId = await createSyntheticCompany(orgA, "Empresa Isolamento (A02)");
    await getMigratorDb()
      .updateTable("companies")
      .set({ sector: "isolamento-a02" })
      .where("id", "=", companyId)
      .execute();

    // org A, dona do dado, enxerga as próprias linhas pelo caminho real da aplicação.
    const resA = await request(appA.getHttpServer())
      .get("/audit-log")
      .query({ entityTable: "companies", entityId: companyId })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(resA.body.total).toBe(2); // insert + update
    expect(resA.body.items[0].entityId).toBe(companyId);

    // org B, mesmo pedindo pelo MESMO entityId, não recebe nenhuma linha — RLS forçado
    // (`organization_id = current_org_id()`) barra a leitura cross-tenant no caminho real.
    const resB = await request(appB.getHttpServer())
      .get("/audit-log")
      .query({ entityTable: "companies", entityId: companyId })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(resB.body.total).toBe(0);
    expect(resB.body.items).toHaveLength(0);
  });

  it("leitura pelo caminho do produto: GET /audit-log devolve exatamente o que o trigger gravou", async () => {
    const companyId = await createSyntheticCompany(orgA, "Empresa Leitura Produto (A02)");
    await getMigratorDb()
      .updateTable("companies")
      .set({ name: "Empresa Leitura Produto (A02) — renomeada" })
      .where("id", "=", companyId)
      .execute();

    const res = await request(appA.getHttpServer())
      .get("/audit-log")
      .query({ entityTable: "companies", entityId: companyId })
      .set("Authorization", "Bearer fake-token")
      .expect(200);

    expect(res.body.total).toBe(2); // insert + update
    const updateItem = res.body.items.find((i: { action: string }) => i.action === "update");
    expect(updateItem).toBeDefined();
    expect(updateItem.entityTable).toBe("companies");
    expect(updateItem.entityId).toBe(companyId);
    expect(updateItem.changes.new.name).toBe("Empresa Leitura Produto (A02) — renomeada");
    expect(updateItem.changes.old.name).toBe("Empresa Leitura Produto (A02)");
  });
});
