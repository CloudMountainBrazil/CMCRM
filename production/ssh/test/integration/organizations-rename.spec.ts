import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OrganizationsModule } from "../../src/modules/organizations/organizations.module.js";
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
 * Renomear a organização (decisão do dono, 07/12/2026): `PATCH /organizations/me/name`, só
 * `org_admin`. Teste de integração real (Supertest): só o `JwtAuthGuard` é trocado; o
 * `OrgAdminGuard`, o serviço, o RLS e o gatilho de auditoria rodam de verdade no banco de teste.
 */
describe("organizations: renomear a organização (Supertest)", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let member: SyntheticUser;
  // Quem a próxima requisição representa — o guarda trocado lê isto a cada chamada.
  let current: SyntheticUser;

  const AUTH = "Bearer fake-token-nao-verificado-guard-mockado";

  beforeAll(async () => {
    org = await createSyntheticOrg("orgname");
    admin = await createSyntheticUser(org, "admin@orgname.test", "org_admin");
    member = await createSyntheticUser(org, "membro@orgname.test", "member");
    current = admin;

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, OrganizationsModule],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.tenantContext = {
            organizationId: org.id,
            userId: current.id,
            actorUserId: current.id,
          };
          req.authClaims = { email: current.email, sub: current.id };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // O MESMO pipe global de `main.ts`: sem ele o DTO não é validado.
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const patchName = (name: unknown) =>
    request(app.getHttpServer()).patch("/organizations/me/name").set("Authorization", AUTH).send({
      name,
    });

  const lerOrg = () =>
    getMigratorDb()
      .selectFrom("organizations")
      .select(["name", "slug"])
      .where("id", "=", org.id)
      .executeTakeFirstOrThrow();

  it("(a) org_admin renomeia e o nome novo aparece em GET /organizations/me", async () => {
    current = admin;
    const res = await patchName("  CloudMountain  ").expect(200);
    expect(res.body.name).toBe("CloudMountain");

    const me = await request(app.getHttpServer())
      .get("/organizations/me")
      .set("Authorization", AUTH)
      .expect(200);
    expect(me.body.name).toBe("CloudMountain");
  });

  it("(b) membro sem papel de administrador recebe 403 e o nome não muda", async () => {
    current = member;
    await patchName("Invasor Ltda").expect(403);
    expect((await lerOrg()).name).toBe("CloudMountain");
  });

  it("(c) a auditoria registra o nome antes e depois, com o autor", async () => {
    current = admin;
    await patchName("CloudMountain Brasil").expect(200);

    const linha = await getMigratorDb()
      .selectFrom("audit_log")
      .select(["actor_user_id", "changes"])
      .where("organization_id", "=", org.id)
      .where("entity_table", "=", "organizations")
      .where("action", "=", "update")
      .orderBy("created_at", "desc")
      .executeTakeFirstOrThrow();
    const changes = linha.changes as { old: { name: string }; new: { name: string } };
    expect(changes.old.name).toBe("CloudMountain");
    expect(changes.new.name).toBe("CloudMountain Brasil");
    expect(linha.actor_user_id).toBe(admin.id);
  });

  it("(d) o slug não muda ao renomear", async () => {
    const antes = (await lerOrg()).slug;
    current = admin;
    await patchName("Outro Nome Qualquer").expect(200);
    expect((await lerOrg()).slug).toBe(antes);
    expect(antes).toBe(org.slug);
  });

  it("(e) recusa nome vazio, só espaços, ausente e longo demais, em pt-BR, sem gravar", async () => {
    current = admin;
    const nomeAtual = (await lerOrg()).name;

    const vazio = await patchName("").expect(400);
    expect(String(vazio.body.message)).toContain("obrigatório");
    const espacos = await patchName("     ").expect(400);
    expect(String(espacos.body.message)).toContain("obrigatório");
    const ausente = await patchName(undefined).expect(400);
    expect(String(ausente.body.message)).toContain("obrigatório");
    const longo = await patchName("x".repeat(121)).expect(400);
    expect(String(longo.body.message)).toContain("no máximo 120 caracteres");

    // No limite exato passa.
    await patchName("y".repeat(120)).expect(200);
    expect((await lerOrg()).name).toBe("y".repeat(120));
    expect(nomeAtual).toBe("Outro Nome Qualquer");
  });
});
