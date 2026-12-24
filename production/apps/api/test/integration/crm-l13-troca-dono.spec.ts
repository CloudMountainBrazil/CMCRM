import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import { sql } from "kysely";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-L13 (dono, 10/12/2026): "troca de dono pela gestora" é defeito. Gestor, Diretor e
 * Administrador trocam o dono de uma oportunidade — inclusive quando o dono atual está INATIVO —
 * para um usuário ATIVO com perfil comercial. O Executivo não troca o dono de oportunidade de
 * outro. A empresa acompanha só se estiver sem dono. Medido na demo: 3 oportunidades abertas com
 * dono inativo que ninguém da gestão conseguia reatribuir (PATCH 400, fila 409, Diretor 403).
 */
describe("CRM-L13: troca de dono pela gestão", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let gestor: SyntheticUser;
  let diretor: SyntheticUser;
  let executivo: SyntheticUser;
  let outroExecutivo: SyntheticUser;
  let donoInativo: SyntheticUser;
  let donoDeOutraEquipe: SyntheticUser;
  let donoAtivo: SyntheticUser;
  let destino: SyntheticUser;
  let destinoNaoComercial: SyntheticUser;
  let destinoInativo: SyntheticUser;
  let stage: Awaited<ReturnType<typeof createSyntheticPipelineStage>>;
  let companySemDono: string;
  let companyComDono: string;
  const auth = { current: null as unknown as SyntheticUser };

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-l13");
    const comPerfil = async (email: string, slug: string) => {
      const u = await createSyntheticUser(org, email, "member");
      await assignProfileBySlug(org, u.id, slug);
      return u;
    };
    admin = await createSyntheticUser(org, "admin@l13.test", "org_admin");
    gestor = await comPerfil("gestor@l13.test", "gestor-comercial");
    diretor = await comPerfil("diretor@l13.test", "diretor-comercial");
    executivo = await comPerfil("exec@l13.test", "executivo-comercial");
    outroExecutivo = await comPerfil("exec2@l13.test", "executivo-comercial");
    destino = await comPerfil("destino@l13.test", "executivo-comercial");
    destinoNaoComercial = await comPerfil("tecnico@l13.test", "pre-vendas");
    destinoInativo = await comPerfil("saiu@l13.test", "executivo-comercial");
    donoInativo = await comPerfil("inativo@l13.test", "executivo-comercial");
    donoDeOutraEquipe = await comPerfil("outra@l13.test", "executivo-comercial");
    donoAtivo = await comPerfil("ativo@l13.test", "executivo-comercial");
    const equipe = await createSyntheticTeam(org, "Equipe L13", gestor.id);
    const outraEquipe = await createSyntheticTeam(org, "Outra equipe L13");
    await assignUserToTeam(gestor.id, equipe);
    await assignUserToTeam(donoInativo.id, equipe);
    await assignUserToTeam(donoAtivo.id, equipe);
    await assignUserToTeam(donoDeOutraEquipe.id, outraEquipe);
    const db = getMigratorDb();
    for (const u of [donoInativo, destinoInativo]) {
      await db.updateTable("users").set({ status: "inativo" }).where("id", "=", u.id).execute();
    }
    stage = await createSyntheticPipelineStage(org);
    companySemDono = await createSyntheticCompany(org, "Empresa sem dono L13");
    companyComDono = await createSyntheticCompany(org, "Empresa com dono L13");
    await db
      .updateTable("companies")
      .set({ owner_user_id: outroExecutivo.id })
      .where("id", "=", companyComDono)
      .execute();
    auth.current = admin;

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          const u = auth.current;
          req.tenantContext = { organizationId: org.id, userId: u.id, actorUserId: u.id };
          req.authClaims = { email: u.email, sub: u.id };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function oportunidade(nome: string, ownerId: string | null, companyId = companySemDono) {
    const id = await createSyntheticOpportunity(org, companyId, stage, nome);
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: ownerId })
      .where("id", "=", id)
      .execute();
    return id;
  }
  async function donoDe(id: string) {
    const r = await getMigratorDb()
      .selectFrom("opportunities")
      .select("owner_user_id")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return r.owner_user_id;
  }
  async function donoDaEmpresa(id: string) {
    const r = await getMigratorDb()
      .selectFrom("companies")
      .select("owner_user_id")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return r.owner_user_id;
  }
  const trocar = (quem: SyntheticUser, id: string, para: SyntheticUser) => {
    auth.current = quem;
    return request(app.getHttpServer())
      .patch(`/opportunities/sem-dono/${id}/dono`)
      .send({ ownerUserId: para.id });
  };

  it("Diretor, Administrador e Gestor (da equipe) trocam o dono INATIVO para um ativo comercial", async () => {
    for (const quem of [diretor, admin, gestor]) {
      const id = await oportunidade(`Inativo ${quem.email}`, donoInativo.id);
      const res = await trocar(quem, id, destino);
      expect(res.status, quem.email).toBe(200);
      expect(await donoDe(id), quem.email).toBe(destino.id);
    }
  });

  it("Diretor e Gestor trocam também um dono ATIVO", async () => {
    for (const quem of [diretor, gestor]) {
      const id = await oportunidade(`Ativo ${quem.email}`, donoAtivo.id);
      expect((await trocar(quem, id, destino)).status, quem.email).toBe(200);
      expect(await donoDe(id)).toBe(destino.id);
    }
  });

  it("a troca fica na trilha de auditoria da oportunidade", async () => {
    const id = await oportunidade("Auditada", donoInativo.id);
    expect((await trocar(diretor, id, destino)).status).toBe(200);
    const r = await sql<{ n: string }>`select count(*)::text n from audit_log
      where organization_id = ${org.id} and entity_table = 'opportunities'
        and changes::text like ${"%" + destino.id + "%"}`.execute(getMigratorDb());
    expect(Number(r.rows[0]!.n)).toBeGreaterThan(0);
  });

  it("a troca avisa no sino quem passa a cuidar e quem deixa de cuidar", async () => {
    const id = await oportunidade("Com aviso", donoAtivo.id);
    expect((await trocar(diretor, id, destino)).status).toBe(200);
    const avisos = await getMigratorDb()
      .selectFrom("notifications")
      .select(["user_id", "title"])
      .where("source_id", "=", id)
      .execute();
    expect(avisos.map((a) => a.user_id).sort()).toEqual([destino.id, donoAtivo.id].sort());
    expect(avisos.every((a) => a.title.includes("Com aviso"))).toBe(true);
  });

  it("Gestor não troca oportunidade de outra equipe (404, o dono não muda)", async () => {
    const id = await oportunidade("Outra equipe", donoDeOutraEquipe.id);
    const res = await trocar(gestor, id, destino);
    expect(res.status).toBe(404);
    expect(await donoDe(id)).toBe(donoDeOutraEquipe.id);
  });

  it("destino inativo ou sem perfil comercial: 422 claro, o dono não muda", async () => {
    const id = await oportunidade("Destino ruim", donoInativo.id);
    const inativo = await trocar(diretor, id, destinoInativo);
    expect(inativo.status).toBe(422);
    expect(JSON.stringify(inativo.body)).toContain("usuário ativo");
    const tecnico = await trocar(diretor, id, destinoNaoComercial);
    expect(tecnico.status).toBe(422);
    expect(JSON.stringify(tecnico.body)).toContain("perfil comercial");
    expect(await donoDe(id)).toBe(donoInativo.id);
  });

  it("Executivo não troca o dono de oportunidade de outro (403); a própria e a sem dono, sim", async () => {
    const alheia = await oportunidade("Alheia", donoAtivo.id);
    const res = await trocar(executivo, alheia, destino);
    expect(res.status).toBe(403);
    expect(await donoDe(alheia)).toBe(donoAtivo.id);

    const inativa = await oportunidade("Alheia inativa", donoInativo.id);
    expect((await trocar(executivo, inativa, destino)).status).toBe(403);

    const propria = await oportunidade("Própria", executivo.id);
    expect((await trocar(executivo, propria, destino)).status).toBe(200);
    const semDono = await oportunidade("Sem dono", null);
    expect((await trocar(executivo, semDono, destino)).status).toBe(200);
  });

  it("Pré-vendas e perfil sem atribuição seguem fora (403)", async () => {
    const presales = await createSyntheticUser(org, "pv@l13.test", "member");
    await assignProfileBySlug(org, presales.id, "pre-vendas");
    const id = await oportunidade("Fora", donoInativo.id);
    expect((await trocar(presales, id, destino)).status).toBe(403);
  });

  it("Empresa acompanha: sem dono recebe o novo dono; com dono não muda", async () => {
    const semDono = await oportunidade("Acompanha", donoInativo.id, companySemDono);
    expect((await trocar(diretor, semDono, destino)).status).toBe(200);
    expect(await donoDaEmpresa(companySemDono)).toBe(destino.id);

    const comDono = await oportunidade("Não acompanha", donoInativo.id, companyComDono);
    expect((await trocar(diretor, comDono, donoAtivo)).status).toBe(200);
    expect(await donoDaEmpresa(companyComDono)).toBe(outroExecutivo.id);
  });

  it("a fila lista as de dono inativo para Diretor/Admin, só as da equipe para o Gestor, e só as sem dono para o Executivo", async () => {
    const inativaDaEquipe = await oportunidade("Fila inativa equipe", donoInativo.id);
    const semDono = await oportunidade("Fila sem dono", null);
    const ativa = await oportunidade("Fila ativa", donoAtivo.id);
    const nomes = async (quem: SyntheticUser) => {
      auth.current = quem;
      const res = await request(app.getHttpServer()).get("/opportunities/sem-dono");
      expect(res.status, quem.email).toBe(200);
      return res.body as Array<{ id: string; ownerStatus: string | null }>;
    };
    for (const quem of [diretor, admin, gestor]) {
      const fila = await nomes(quem);
      const ids = fila.map((o) => o.id);
      expect(ids, quem.email).toContain(inativaDaEquipe);
      expect(ids, quem.email).toContain(semDono);
      expect(ids, quem.email).not.toContain(ativa);
      expect(fila.find((o) => o.id === inativaDaEquipe)!.ownerStatus).toBe("inativo");
    }
    const exec = (await nomes(executivo)).map((o) => o.id);
    expect(exec).toContain(semDono);
    expect(exec).not.toContain(inativaDaEquipe);
  });

  it("a fila do Gestor não traz a oportunidade inativa de OUTRA equipe", async () => {
    await getMigratorDb()
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", donoDeOutraEquipe.id)
      .execute();
    const id = await oportunidade("Inativa outra equipe", donoDeOutraEquipe.id);
    auth.current = gestor;
    const g = await request(app.getHttpServer()).get("/opportunities/sem-dono");
    expect((g.body as Array<{ id: string }>).map((o) => o.id)).not.toContain(id);
    auth.current = diretor;
    const d = await request(app.getHttpServer()).get("/opportunities/sem-dono");
    expect((d.body as Array<{ id: string }>).map((o) => o.id)).toContain(id);
  });
});
