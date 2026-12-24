import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import type { ExecutionContext } from "@nestjs/common";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { LeadsModule } from "../../src/modules/leads/leads.module.js";
import { PeopleModule } from "../../src/modules/people/people.module.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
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
 * CRM-L14 (11/12/2026) — (1) `/people/export` não cai em `/:id` e id que não é uuid dá 400, nunca
 * 500; (2) exportação CSV de pessoas e leads (recorte por perfil, anonimizado fora, 403 sem
 * `reports.view`, auditoria); (3) 20b: conta LOCAL desativada volta no modo `managed`, conta
 * vinculada ao CMIaM é recusada com 409.
 */
describe("CRM-L14", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let executivo: SyntheticUser;
  let semRelatorios: SyntheticUser;
  let atual: SyntheticUser;
  let app: NestFastifyApplication;

  const como = (u: SyntheticUser) => {
    atual = u;
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-l14");
    admin = await createSyntheticUser(org, "admin@crm-l14.test", "org_admin");
    executivo = await createSyntheticUser(org, "exec@crm-l14.test", "member");
    semRelatorios = await createSyntheticUser(org, "sem@crm-l14.test", "member");
    const perfil = await getMigratorDb()
      .insertInto("permission_profiles")
      .values({
        organization_id: org.id,
        slug: "sem-relatorios",
        name: "Sem relatórios",
        job_role: "comercial",
        capabilities: JSON.stringify(["business.write"]),
        is_system: false,
        data_scope: "legacy",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await getMigratorDb()
      .updateTable("users")
      .set({ permission_profile_id: perfil.id })
      .where("id", "=", semRelatorios.id)
      .execute();

    atual = admin;
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PeopleModule,
        LeadsModule,
        UsersTeamsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.tenantContext = { organizationId: org.id, userId: atual.id, actorUserId: atual.id };
          req.authClaims = { email: atual.email, sub: atual.id };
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
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("item 1: id que não é uuid em /:id dá 400; /export não é engolida por /:id", async () => {
    como(admin);
    const ruim = await request(app.getHttpServer()).get("/people/nao-e-uuid");
    expect(ruim.status).toBe(400);
    const lead = await request(app.getHttpServer()).get("/leads/nao-e-uuid");
    expect(lead.status).toBe(400);
    const exp = await request(app.getHttpServer()).get("/people/export");
    expect(exp.status).toBe(200);
    expect(exp.headers["content-type"]).toContain("text/csv");
  });

  it("item 1: o filtro global converte erro de uuid do driver em 400 (rotas sem pipe)", () => {
    const enviado: { status?: number; corpo?: { message?: unknown } } = {};
    const resposta = {
      status(s: number) {
        enviado.status = s;
        return resposta;
      },
      send(c: { message?: unknown }) {
        enviado.corpo = c;
        return resposta;
      },
      header: () => resposta,
    };
    const log = { error: () => undefined, warn: () => undefined, setContext: () => undefined };
    const filtro = new AllExceptionsFilter(log as never);
    const host = {
      switchToHttp: () => ({
        getResponse: () => resposta,
        getRequest: () => ({ id: "r", url: "/x", method: "GET", routeOptions: { url: "/x" } }),
      }),
    };
    const erroDoDriver = Object.assign(new Error('invalid input syntax for type uuid: "export"'), {
      code: "22P02",
    });
    filtro.catch(erroDoDriver, host as never);
    expect(enviado.status).toBe(400);
    expect(String(enviado.corpo?.message)).toContain("UUID");
    // outro 22P02 (não uuid) e erro comum continuam 500
    filtro.catch(
      Object.assign(new Error("invalid input syntax for type integer"), { code: "22P02" }),
      host as never,
    );
    expect(enviado.status).toBe(500);
  });

  it("item 2: CSV de pessoas — recorte por perfil, anonimizada fora, auditoria, 403 sem reports.view", async () => {
    const db = getMigratorDb();
    await db
      .insertInto("people")
      .values([
        { organization_id: org.id, name: "Pessoa Do Admin", owner_user_id: admin.id },
        { organization_id: org.id, name: "Pessoa Do Exec", owner_user_id: executivo.id },
        {
          organization_id: org.id,
          name: "Pessoa Anonimizada",
          owner_user_id: executivo.id,
          anonymized_at: new Date().toISOString(),
        },
        { organization_id: org.id, name: "=HYPERLINK(1)", owner_user_id: executivo.id },
      ])
      .execute();

    como(admin);
    const ad = await request(app.getHttpServer()).get("/people/export").expect(200);
    expect(ad.headers["content-disposition"]).toContain("pessoas-");
    expect(ad.text.charCodeAt(0)).toBe(0xfeff);
    expect(ad.text).toContain("Pessoa Do Admin");
    expect(ad.text).toContain("Pessoa Do Exec");
    expect(ad.text).not.toContain("Pessoa Anonimizada");
    expect(ad.text).toContain(`"'=HYPERLINK(1)"`);

    como(executivo);
    const ex = await request(app.getHttpServer()).get("/people/export").expect(200);
    expect(ex.text).toContain("Pessoa Do Exec");
    expect(ex.text).not.toContain("Pessoa Do Admin");

    como(semRelatorios);
    await request(app.getHttpServer()).get("/people/export").expect(403);

    const trilha = await db
      .selectFrom("audit_log")
      .select("id")
      .where("organization_id", "=", org.id)
      .where("action", "=", "people.export")
      .execute();
    expect(trilha).toHaveLength(3); // 1 do teste do item 1 + 2 (admin e executivo); o 403 não grava
  });

  it("item 2: CSV de leads — recorte por perfil, anonimizado fora, sem a mensagem livre, 403 sem reports.view", async () => {
    const db = getMigratorDb();
    await db
      .insertInto("leads")
      .values([
        {
          organization_id: org.id,
          contact_name: "Lead Do Admin",
          origin: "manual",
          owner_user_id: admin.id,
        },
        {
          organization_id: org.id,
          contact_name: "Lead Do Exec",
          origin: "manual",
          owner_user_id: executivo.id,
          message: "mensagem-livre-reservada",
        },
        {
          organization_id: org.id,
          contact_name: "Lead Anonimizado",
          origin: "manual",
          owner_user_id: executivo.id,
          anonymized_at: new Date().toISOString(),
        },
      ])
      .execute();

    como(admin);
    const ad = await request(app.getHttpServer()).get("/leads/export").expect(200);
    expect(ad.text).toContain("Lead Do Admin");
    expect(ad.text).toContain("Lead Do Exec");
    expect(ad.text).not.toContain("Lead Anonimizado");
    expect(ad.text).not.toContain("mensagem-livre-reservada");

    como(executivo);
    const ex = await request(app.getHttpServer()).get("/leads/export").expect(200);
    expect(ex.text).toContain("Lead Do Exec");
    expect(ex.text).not.toContain("Lead Do Admin");

    como(semRelatorios);
    await request(app.getHttpServer()).get("/leads/export").expect(403);
  });

  it("item 3 (20b): managed — conta local desativada é reativada pelo admin; vinculada ao CMIaM recebe 409", async () => {
    const db = getMigratorDb();
    const local = await createSyntheticUser(org, "local@crm-l14.test", "member");
    const vinculada = await createSyntheticUser(org, "vinc@crm-l14.test", "member");
    await db
      .insertInto("iam_integration")
      .values({ organization_id: org.id, integration_mode: "managed" })
      .execute();
    await db
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: vinculada.id,
        external_id: randomUUID(),
        status: "active",
      })
      .execute();

    como(admin);
    for (const u of [local, vinculada]) {
      await db
        .updateTable("users")
        .set({ status: "inativo", deactivated_at: new Date().toISOString() })
        .where("id", "=", u.id)
        .execute();
    }

    const lista = await request(app.getHttpServer()).get("/users?includeInactive=true").expect(200);
    const porEmail = new Map(
      (lista.body as Array<{ email: string; linkedToCmiam: boolean }>).map((u) => [u.email, u]),
    );
    expect(porEmail.get(local.email)?.linkedToCmiam).toBe(false);
    expect(porEmail.get(vinculada.email)?.linkedToCmiam).toBe(true);

    const recusa = await request(app.getHttpServer()).post(`/users/${vinculada.id}/reactivate`);
    expect(recusa.status).toBe(409);
    expect(String(recusa.body.message)).toContain("CMIaM");

    const ok = await request(app.getHttpServer()).post(`/users/${local.id}/reactivate`);
    expect(ok.status).toBeLessThan(300);
    const depois = await db
      .selectFrom("users")
      .select("status")
      .where("id", "=", local.id)
      .executeTakeFirstOrThrow();
    expect(depois.status).toBe("ativo");
    const outra = await db
      .selectFrom("users")
      .select("status")
      .where("id", "=", vinculada.id)
      .executeTakeFirstOrThrow();
    expect(outra.status).toBe("inativo");

    // auditoria da reativação: o gatilho de `users` grava a mudança de estado
    const trilha = await db
      .selectFrom("audit_log")
      .select("id")
      .where("organization_id", "=", org.id)
      .where("entity_table", "=", "users")
      .where("entity_id", "=", local.id)
      .execute();
    expect(trilha.length).toBeGreaterThan(0);
  });

  it("CMIaM universal: em managed, desativar e remover conta vinculada dão 409 e nada muda", async () => {
    const db = getMigratorDb();
    const vinculada = await createSyntheticUser(org, "vinc2@crm-l14.test", "member");
    const local = await createSyntheticUser(org, "local2@crm-l14.test", "member");
    // o teste anterior já deixou a organização em `managed`
    await db
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: vinculada.id,
        external_id: randomUUID(),
        status: "active",
      })
      .execute();

    como(admin);
    for (const acao of ["deactivate", "remove"]) {
      const r = await request(app.getHttpServer()).post(`/users/${vinculada.id}/${acao}`).send({});
      expect(r.status, acao).toBe(409);
      expect(String(r.body.message), acao).toContain("CMIaM");
    }
    const intacta = await db
      .selectFrom("users")
      .select(["status", "email"])
      .where("id", "=", vinculada.id)
      .executeTakeFirstOrThrow();
    expect(intacta).toEqual({ status: "ativo", email: "vinc2@crm-l14.test" });

    // a conta sem vínculo continua sendo desativada aqui
    const ok = await request(app.getHttpServer()).post(`/users/${local.id}/deactivate`).send({});
    expect(ok.status).toBeLessThan(300);
  });
});
