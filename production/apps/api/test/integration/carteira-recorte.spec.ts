import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import type { ExecutionContext } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AiAnalysisModule } from "../../src/modules/ai-analysis/ai-analysis.module.js";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { EconomicGroupsModule } from "../../src/modules/economic-groups/economic-groups.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { IntegrationsModule } from "../../src/modules/integrations/integrations.module.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Dado de cliente (QUALITY, 25/12/2026): análises salvas e agendadas, grupos econômicos e a fila
 * do Read.ai entregavam ao vendedor o que é de outra carteira.
 */
describe("carteira: vendedor x administradora por rota", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let admin: SyntheticUser;
  let vendedor: SyntheticUser;
  const ids: Record<string, string> = {};

  const as = (user: SyntheticUser) => {
    const h = (r: request.Test) =>
      r.set("x-test-viewer-id", user.id).set("x-test-viewer-email", user.email);
    const s = () => request(app.getHttpServer());
    return {
      get: (u: string) => h(s().get(u)),
      post: (u: string) => h(s().post(u)),
      patch: (u: string) => h(s().patch(u)),
      del: (u: string) => h(s().delete(u)),
    };
  };
  const nomes = (body: unknown) => (body as Array<{ name: string }>).map((x) => x.name).sort();

  beforeAll(async () => {
    org = await createSyntheticOrg("carteira");
    const db = getMigratorDb();
    const tag = org.id.slice(0, 8);
    admin = await createSyntheticUser(org, `admin-${tag}@carteira.test`, "org_admin");
    vendedor = await createSyntheticUser(org, `vend-${tag}@carteira.test`, "member");
    await assignProfileBySlug(org, vendedor.id, "executivo-comercial");

    const minha = await createSyntheticCompany(org, "Empresa do vendedor");
    const alheia = await createSyntheticCompany(org, "Empresa alheia");
    ids.minha = minha;
    ids.alheia = alheia;
    for (const [company, owner] of [
      [minha, vendedor.id],
      [alheia, admin.id],
    ] as const) {
      await db
        .updateTable("companies")
        .set({ owner_user_id: owner })
        .where("id", "=", company)
        .execute();
    }
    async function grupo(name: string, controlling: string, members: string[]) {
      const row = await db
        .insertInto("economic_groups")
        .values({
          organization_id: org.id,
          name,
          sector: "",
          controlling_company_id: controlling,
          regions: [],
          risks: [],
          tags: [],
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      for (const member of members) {
        await db
          .updateTable("companies")
          .set({ economic_group_id: row.id })
          .where("id", "=", member)
          .execute();
      }
      return row.id;
    }
    const outra = await createSyntheticCompany(org, "Outra alheia");
    ids.misto = await grupo("Grupo misto", alheia, [minha, alheia]);
    ids.grupoAlheio = await grupo("Grupo alheio", outra, [outra]);
    ids.pessoaAlheia = await createSyntheticPerson(org, "Pessoa alheia");
    await db
      .updateTable("people")
      .set({ owner_user_id: admin.id })
      .where("id", "=", ids.pessoaAlheia)
      .execute();
    for (const economic_group_id of [ids.misto, ids.grupoAlheio]) {
      await db
        .insertInto("economic_group_key_people")
        .values({ organization_id: org.id, economic_group_id, person_id: ids.pessoaAlheia })
        .execute();
    }
    for (const [chave, user] of [
      ["minhaAnalise", vendedor],
      ["analiseAlheia", admin],
    ] as const) {
      const saved = await db
        .insertInto("ai_saved_analyses")
        .values({
          organization_id: org.id,
          created_by_user_id: user.id,
          name: chave,
          prompt: "p",
          summary: "s",
          blocks: JSON.stringify([]),
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      ids[chave] = saved.id;
      await db
        .insertInto("ai_analysis_schedules")
        .values({
          organization_id: org.id,
          created_by_user_id: user.id,
          name: chave,
          prompt: "p",
          cadence: "diaria",
          next_run_at: new Date(Date.now() + 86_400_000).toISOString(),
        })
        .execute();
    }
    const reuniao = await db
      .insertInto("readai_meetings")
      .values({ organization_id: org.id, external_meeting_id: randomUUID(), summary: "cliente" })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    ids.reuniao = reuniao.id;

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        AiAnalysisModule,
        CompaniesModule,
        EconomicGroupsModule,
        IntegrationsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          const userId = req.headers["x-test-viewer-id"] as string;
          const email = req.headers["x-test-viewer-email"] as string;
          req.tenantContext = { organizationId: org.id, userId, actorUserId: userId };
          req.authClaims = { email, sub: userId };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 90000);

  afterAll(async () => {
    await app?.close();
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("análises salvas: o vendedor lista e abre só as suas", async () => {
    expect(nomes((await as(vendedor).get("/ai-analysis/saved")).body)).toEqual(["minhaAnalise"]);
    expect((await as(admin).get("/ai-analysis/saved")).body).toHaveLength(2);
    expect((await as(vendedor).get(`/ai-analysis/saved/${ids.analiseAlheia}`)).status).toBe(404);
    expect((await as(vendedor).get(`/ai-analysis/saved/${ids.minhaAnalise}`)).status).toBe(200);
    expect((await as(admin).get(`/ai-analysis/saved/${ids.minhaAnalise}`)).status).toBe(200);
  });

  it("agendamentos: o vendedor vê só os seus", async () => {
    expect(nomes((await as(vendedor).get("/ai-analysis/schedules")).body)).toEqual([
      "minhaAnalise",
    ]);
    expect((await as(admin).get("/ai-analysis/schedules")).body).toHaveLength(2);
  });

  it("grupos, leitura: só com empresa visível, e só ela e a pessoa visível", async () => {
    expect(nomes((await as(vendedor).get("/economic-groups")).body)).toEqual(["Grupo misto"]);
    expect((await as(admin).get("/economic-groups")).body).toHaveLength(2);
    expect((await as(vendedor).get(`/economic-groups/${ids.grupoAlheio}`)).status).toBe(404);
    const ficha = (await as(vendedor).get(`/economic-groups/${ids.misto}`)).body;
    expect(nomes(ficha.companies)).toEqual(["Empresa do vendedor"]);
    expect(ficha.controllingCompanyName).toBeNull();
    expect(ficha.keyPeople).toEqual([]);
    const daAdmin = (await as(admin).get(`/economic-groups/${ids.misto}`)).body;
    expect(daAdmin.companies).toHaveLength(2);
    expect(daAdmin.controllingCompanyName).toBe("Empresa alheia");
    expect(daAdmin.keyPeople).toHaveLength(1);
  });

  it("grupos, escrita: grupo alheio é 404; corpo vazio não chega ao banco", async () => {
    const v = as(vendedor);
    const alheio = `/economic-groups/${ids.grupoAlheio}`;
    expect((await v.patch(alheio).send({ notes: "x" })).status).toBe(404);
    expect((await v.patch(alheio).send({})).status).toBe(404);
    expect((await v.post(`${alheio}/companies`).send({ companyId: ids.minha })).status).toBe(404);
    expect((await v.post(`${alheio}/key-people`).send({ personId: ids.pessoaAlheia })).status).toBe(
      404,
    );
    expect((await v.del(`${alheio}/key-people/${ids.pessoaAlheia}`)).status).toBe(404);
    expect(
      (await v.del(`/economic-groups/${ids.misto}/key-people/${ids.pessoaAlheia}`)).status,
    ).toBe(404);
    expect((await v.del(`${alheio}/companies/${ids.alheia}`)).status).toBe(404);
    expect(
      (await v.post("/economic-groups").send({ name: "Novo", controllingCompanyId: ids.alheia }))
        .status,
    ).toBe(404);
    expect((await as(admin).patch(alheio).send({})).status).toBe(400);
    expect((await as(admin).patch(alheio).send({ notes: "ok" })).status).toBe(200);
  });

  it("Read.ai sem vínculo: só quem vê a organização", async () => {
    const lista = "/integrations/read-ai/unmatched";
    expect((await as(vendedor).get(lista)).body).toEqual([]);
    expect((await as(admin).get(lista)).body).toHaveLength(1);
    const base = `/integrations/read-ai/${ids.reuniao}`;
    expect((await as(vendedor).post(`${base}/discard`)).status).toBe(404);
    expect((await as(vendedor).post(`${base}/match`).send({ companyId: ids.minha })).status).toBe(
      404,
    );
    expect((await as(admin).post(`${base}/discard`)).status).toBeLessThan(300);
  });

  it("análise agendada: criar e religar passam pela trava do pedido direto", async () => {
    const corpo = { name: "nova", prompt: "faturamento do mês", cadence: "diaria" };
    expect((await as(vendedor).post("/ai-analysis/schedules").send(corpo)).status).toBe(403);
    expect((await as(admin).post("/ai-analysis/schedules").send(corpo)).status).toBeLessThan(300);
    const meu = (await as(vendedor).get("/ai-analysis/schedules")).body[0].id as string;
    const toggle = `/ai-analysis/schedules/${meu}/toggle`;
    expect((await as(vendedor).post(toggle).send({ enabled: false })).status).toBeLessThan(300);
    expect((await as(vendedor).post(toggle).send({ enabled: true })).status).toBe(403);
  });

  it("pré-vendas e gestor, com recorte de oportunidade, também só veem o que é seu", async () => {
    const corpo = { name: "n", prompt: "faturamento", cadence: "diaria" };
    for (const slug of ["pre-vendas", "gestor-comercial"]) {
      const quem = await createSyntheticUser(org, `${slug}-${org.id.slice(0, 8)}@c.test`, "member");
      await assignProfileBySlug(org, quem.id, slug);
      expect((await as(quem).get("/ai-analysis/saved")).body, slug).toEqual([]);
      expect((await as(quem).get(`/ai-analysis/saved/${ids.analiseAlheia}`)).status).toBe(404);
      expect((await as(quem).get("/ai-analysis/schedules")).body, slug).toEqual([]);
      expect((await as(quem).get("/integrations/read-ai/unmatched")).body, slug).toEqual([]);
      expect((await as(quem).post("/ai-analysis/schedules").send(corpo)).status).toBe(403);
    }
  });

  const grupoDe = async (companyId: string) =>
    (
      await getMigratorDb()
        .selectFrom("companies")
        .select("economic_group_id")
        .where("id", "=", companyId)
        .executeTakeFirstOrThrow()
    ).economic_group_id;

  it("empresa, edição: vendedor não entra em grupo alheio; responde como inexistente", async () => {
    const url = `/companies/${ids.minha}`;
    await as(admin).patch(url).send({ economicGroupId: null });
    const alheio = await as(vendedor).patch(url).send({ economicGroupId: ids.grupoAlheio });
    const nada = await as(vendedor).patch(url).send({ economicGroupId: randomUUID() });
    expect(alheio.status).toBe(400);
    expect([alheio.status, alheio.body.message]).toEqual([nada.status, nada.body.message]);
    expect(await grupoDe(ids.minha)).toBeNull();
    expect((await as(vendedor).get(`/economic-groups/${ids.grupoAlheio}`)).status).toBe(404);
  });

  it("empresa, criação: vendedor não nasce em grupo alheio; administradora sim", async () => {
    const corpo = { name: "Nova no alheio", economicGroupId: ids.grupoAlheio };
    expect((await as(vendedor).post("/companies").send(corpo)).status).toBe(400);
    expect((await as(admin).post("/companies").send(corpo)).status).toBe(201);
    const url = `/companies/${ids.alheia}`;
    for (const economicGroupId of [ids.grupoAlheio, ids.misto]) {
      expect((await as(admin).patch(url).send({ economicGroupId })).status).toBe(200);
    }
  });

  it("grupo vazio: quem criou o vê, vincula e tira; outro vendedor não o vê", async () => {
    const criado = await as(vendedor).post("/economic-groups").send({ name: "Meu vazio" });
    expect(criado.status).toBe(201);
    expect(nomes((await as(vendedor).get("/economic-groups")).body)).toContain("Meu vazio");
    expect((await as(vendedor).get(`/economic-groups/${criado.body.id}`)).status).toBe(200);
    const outro = await createSyntheticUser(org, `v2-${org.id.slice(0, 8)}@c.test`, "member");
    await assignProfileBySlug(org, outro.id, "executivo-comercial");
    expect(nomes((await as(outro).get("/economic-groups")).body)).toEqual([]);
    expect((await as(outro).get(`/economic-groups/${criado.body.id}`)).status).toBe(404);
    const gestor = await createSyntheticUser(org, `g2-${org.id.slice(0, 8)}@c.test`, "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    expect(nomes((await as(gestor).get("/economic-groups")).body)).toContain("Meu vazio");
    const ficha = `/economic-groups/${criado.body.id}`;
    expect((await as(gestor).get(ficha)).status).toBe(200);
    const url = `/companies/${ids.minha}`;
    const vincula = await as(vendedor).post(`${ficha}/companies`).send({ companyId: ids.minha });
    expect(vincula.status).toBeLessThan(300);
    expect(await grupoDe(ids.minha)).toBe(criado.body.id);
    expect(nomes((await as(vendedor).get(ficha)).body.companies)).toEqual(["Empresa do vendedor"]);
    expect((await as(vendedor).patch(url).send({ economicGroupId: null })).status).toBe(200);
    expect(await grupoDe(ids.minha)).toBeNull();
  });

  it("holding: grupo alheio não recebe o vendedor; holding nova agrupa", async () => {
    const db = getMigratorDb();
    const { controlling_company_id } = await db
      .selectFrom("economic_groups")
      .select("controlling_company_id")
      .where("id", "=", ids.grupoAlheio)
      .executeTakeFirstOrThrow();
    await db
      .updateTable("companies")
      .set({ tax_id: "11222333000181", cnpj_root: "11222333" })
      .where("id", "=", controlling_company_id as string)
      .execute();
    const cadastro = (holdingCnpj: string, name: string) =>
      as(vendedor)
        .post("/economic-groups/from-cnpj")
        .send({ company: { name }, holdingCnpj, holdingName: `${name} H`, groupName: name });
    const alheia = await cadastro("11222333000181", "Filha da alheia");
    expect(alheia.status).toBe(201);
    expect(alheia.body.group).toBeNull();
    expect(await grupoDe(alheia.body.company.id)).toBeNull();
    const nova = await cadastro("45723174000110", "Filha da nova");
    expect(nova.status).toBe(201);
    expect(await grupoDe(nova.body.company.id)).toBe(nova.body.group.id);
  }, 60000);

  // Furo 10 (QUALITY, 25/12): o CNPJ da empresa-mãe de outro puxava a empresa dele para o grupo novo.
  async function mae(digitos: string, owner: string, grupoId: string | null = null) {
    const id = await createSyntheticCompany(org, `Mãe ${digitos}`);
    await getMigratorDb()
      .updateTable("companies")
      .set({
        owner_user_id: owner,
        cnpj_root: digitos.slice(0, 8),
        tax_id: digitos,
        economic_group_id: grupoId,
      })
      .where("id", "=", id)
      .execute();
    return id;
  }
  const filha = async (quem: SyntheticUser, holdingCnpj: string) => {
    const res = await as(quem)
      .post("/economic-groups/from-cnpj")
      .send({ company: { name: `Filha ${holdingCnpj}` }, holdingCnpj, groupName: holdingCnpj });
    expect(res.status).toBe(201);
    return res.body;
  };

  it.each([
    ["sem grupo", "33444555000181", false],
    ["em outro grupo", "55666777000181", true],
  ])(
    "holding: mãe alheia %s não é tocada",
    async (_caso, cnpj, agrupada) => {
      const grupoAntes = agrupada ? ids.grupoAlheio! : null;
      const maeId = await mae(cnpj, admin.id, grupoAntes);
      const corpo = await filha(vendedor, cnpj);
      expect(corpo).toMatchObject({
        group: null,
        holdingCompanyId: null,
        holdingAlreadyExisted: false,
      });
      expect(await grupoDe(corpo.company.id)).toBeNull();
      expect(await grupoDe(maeId)).toBe(grupoAntes);
    },
    60000,
  );

  it.each([
    ["administradora agrupa mãe de outro", "66777888000181", () => admin, () => vendedor],
    ["vendedor agrupa a própria mãe", "77888999000181", () => vendedor, () => vendedor],
  ])(
    "holding: %s",
    async (_caso, cnpj, quem, dono) => {
      const maeId = await mae(cnpj, dono().id);
      const corpo = await filha(quem(), cnpj);
      expect(corpo.holdingCompanyId).toBe(maeId);
      expect(await grupoDe(maeId)).toBe(corpo.group.id);
      expect(await grupoDe(corpo.company.id)).toBe(corpo.group.id);
    },
    60000,
  );

  // Furo 11 (QUALITY, 25/12): CNPJ digitado não pode contar ao vendedor o que é de outra carteira.
  describe("furo 11: duplicidade de CNPJ fora da carteira", () => {
    const RAIZ_FORA =
      "Já existe empresa com esta raiz de CNPJ, fora da sua carteira; fale com o gestor.";
    const CNPJ_FORA =
      "já existe uma empresa com este CNPJ, fora da sua carteira; fale com o gestor";
    const SOCIO = "***123456**";
    const alheio = "24681357000140";
    const filialAlheia = "24681357000221";
    let segredo: string;

    async function empresa(name: string, taxId: string, owner: string, socios: unknown[] = []) {
      const id = await createSyntheticCompany(org, name);
      await getMigratorDb()
        .updateTable("companies")
        .set({
          owner_user_id: owner,
          tax_id: taxId,
          cnpj_root: taxId.slice(0, 8),
          partners: JSON.stringify(socios),
        })
        .where("id", "=", id)
        .execute();
      return id;
    }
    function receita(partners: unknown[] = []) {
      const fonte = app.get(CnpjEnrichmentService, { strict: false });
      vi.spyOn(fonte, "lookup").mockImplementation(
        async (cnpj) => ({ cnpj: cnpj.replace(/\D/g, ""), partners }) as never,
      );
      vi.spyOn(fonte, "tryEnrich").mockResolvedValue(null);
    }
    const analisa = async (quem: SyntheticUser, cnpj: string) => {
      const res = await as(quem).post("/companies/cnpj-analysis").send({ cnpj });
      expect(res.status).toBe(201);
      return res.body;
    };
    const semSegredo = (body: unknown) => {
      expect(JSON.stringify(body)).not.toContain("Segredo");
      expect(JSON.stringify(body)).not.toContain(segredo);
    };

    beforeAll(async () => {
      const socio = { kind: "pessoa-fisica", name: "Sócia", document: SOCIO };
      segredo = await empresa("Segredo SA", alheio, admin.id, [socio]);
    });

    it.each([
      ["mesmo CNPJ", alheio],
      ["mesma raiz", filialAlheia],
    ])("análise, %s: vendedor recebe aviso sem nome nem id", async (_caso, cnpj) => {
      receita();
      const corpo = await analisa(vendedor, cnpj);
      expect(corpo).toMatchObject({
        verdict: "mesma-empresa",
        explanation: RAIZ_FORA,
        sameRootCompanies: [],
      });
      semSegredo(corpo);
      expect((await analisa(admin, cnpj)).sameRootCompanies[0].id).toBe(segredo);
    });

    it("análise: sugestão por sócio e holding não citam empresa alheia", async () => {
      receita([{ kind: "pessoa-fisica", name: "Sócia", document: SOCIO }]);
      const porSocio = await analisa(vendedor, "35792468000140");
      expect(porSocio).toMatchObject({ verdict: "sem-vinculo", personSuggestions: [] });
      semSegredo(porSocio);
      expect((await analisa(admin, "35792468000140")).verdict).toBe("sugestao-por-pessoa-fisica");

      receita([{ kind: "pessoa-juridica-nacional", name: "Mãe", document: "24681357" }]);
      const porHolding = await analisa(vendedor, "35792468000140");
      expect(porHolding.holding.existingCompanyId).toBeNull();
      semSegredo(porHolding);
      expect((await analisa(admin, "35792468000140")).holding.existingCompanyId).toBe(segredo);
    });

    it("análise: na mesma raiz, o vendedor vê só a sua, sem contar a alheia", async () => {
      receita();
      await empresa("Segredo matriz", "46813579000102", admin.id);
      const minha = await empresa("Filial minha", "46813579000293", vendedor.id);
      const corpo = await analisa(vendedor, "46813579000102");
      expect(corpo.sameRootCompanies.map((c: { id: string }) => c.id)).toEqual([minha]);
      expect(JSON.stringify(corpo)).not.toContain("Segredo");
    });

    it("cadastro e edição: 409 sem nome nem id; a administradora recebe os dois", async () => {
      receita();
      const corpo = { name: "Repetida", taxId: alheio };
      for (const res of [
        await as(vendedor).post("/companies").send(corpo),
        await as(vendedor).patch(`/companies/${ids.minha}`).send({ taxId: alheio }),
      ]) {
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(CNPJ_FORA);
        semSegredo(res.body);
      }
      const doAdmin = await as(admin).post("/companies").send(corpo);
      expect(doAdmin.body).toMatchObject({ existingCompanyId: segredo });
      expect(doAdmin.body.message).toContain("Segredo SA");
    });

    it("importação CSV: a linha repetida não leva nome nem id", async () => {
      const servico = app.get(CompaniesService, { strict: false });
      const importa = (quem: SyntheticUser) =>
        servico.importCsv(tenantOf(org, quem), `nome,cnpj\nRepetida,${alheio}\n`, {
          dryRun: true,
          viewerEmail: quem.email,
        });
      const doVendedor = await importa(vendedor);
      expect(doVendedor.skipped).toEqual([{ row: 2, reason: CNPJ_FORA }]);
      expect((await importa(admin)).skipped[0]?.existingCompanyId).toBe(segredo);
    });
  });
});
