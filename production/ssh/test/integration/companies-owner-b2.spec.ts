import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { EconomicGroupsModule } from "../../src/modules/economic-groups/economic-groups.module.js";
import { EconomicGroupsService } from "../../src/modules/economic-groups/economic-groups.service.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Obra "Dono e pipeline", B2 (16/11/2026) — backend do dono da conta.
 *
 * Cobre as sete provas da seção B2 do plano + a regressão de CADA chamador de
 * `CompaniesService.create`: `POST /companies` (controller) e `EconomicGroupsService.
 * createCompanyWithHoldingGroup` (dois `create`). A conversão de lead NÃO cria empresa (o dono
 * vai para a oportunidade) e o espelho do PreSales insere direto com dono nulo — ver
 * `docs/` (D-DONO-CONTA) para a lista completa e por que cada um está ou não aqui.
 *
 * HTTP real (supertest + Fastify) com o `JwtAuthGuard` trocado por um que lê o usuário do
 * cabeçalho `x-test-user`; `BusinessWriteGuard` e as checagens de capacidade são os REAIS.
 */
const ORG_USERS = new Map<string, { user: SyntheticUser; org: SyntheticOrg }>();

const guardPorCabecalho = {
  canActivate: (context: ExecutionContext) => {
    const req = context.switchToHttp().getRequest();
    const entry = ORG_USERS.get(String(req.headers["x-test-user"]));
    if (!entry) return false;
    req.tenantContext = {
      organizationId: entry.org.id,
      userId: entry.user.id,
      actorUserId: entry.user.id,
    };
    req.authClaims = { email: entry.user.email, sub: entry.user.id };
    return true;
  },
};

describe("Dono da conta — backend (B2)", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let app: NestFastifyApplication;
  let groups: EconomicGroupsService;

  let admin: SyntheticUser;
  let executivo: SyntheticUser; // reassign + queue
  let semReassign: SyntheticUser; // só business.write (pré-vendas com `reassign` retirado)
  let preVendas: SyntheticUser; // reassign, SEM queue
  let visualizador: SyntheticUser;
  let donoAtivo: SyntheticUser;
  let donoOutroTenant: SyntheticUser;

  const as = (user: SyntheticUser) => ({ "x-test-user": user.email });
  const http = () => request(app.getHttpAdapter().getInstance().server);

  async function criarConta(
    org: SyntheticOrg,
    nome: string,
    ownerUserId: string | null,
    extra: { archived?: boolean } = {},
  ): Promise<string> {
    const id = await createSyntheticCompany(org, nome, {});
    await getMigratorDb()
      .updateTable("companies")
      .set({
        owner_user_id: ownerUserId,
        ...(extra.archived ? { archived_at: new Date().toISOString() } : {}),
      })
      .where("id", "=", id)
      .execute();
    return id;
  }

  async function donoDe(id: string): Promise<string | null> {
    const row = await getMigratorDb()
      .selectFrom("companies")
      .select(["owner_user_id as ownerUserId"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return row.ownerUserId;
  }

  async function usuarioComStatus(org: SyntheticOrg, email: string, status: string) {
    const user = await createSyntheticUser(org, email, "member");
    await getMigratorDb().updateTable("users").set({ status }).where("id", "=", user.id).execute();
    return user;
  }

  async function reg(user: SyntheticUser, org: SyntheticOrg) {
    ORG_USERS.set(user.email, { user, org });
    return user;
  }

  beforeAll(async () => {
    orgA = await createSyntheticOrg("b2-dono-a");
    orgB = await createSyntheticOrg("b2-dono-b");
    admin = await reg(await createSyntheticUser(orgA, "admin@b2.cmcrm", "org_admin"), orgA);
    executivo = await reg(await createSyntheticUser(orgA, "exec@b2.cmcrm", "member"), orgA);
    await assignProfileBySlug(orgA, executivo.id, "executivo-comercial");
    semReassign = await reg(await createSyntheticUser(orgA, "semreassign@b2.cmcrm"), orgA);
    // O membro sintético padrão herda o seed do executivo (com `reassign`/`queue`): aqui ele
    // vira um perfil PERSONALIZADO só com `business.write`, o "pré-vendas com reassign retirado".
    const soEscrita = await getMigratorDb()
      .insertInto("permission_profiles")
      .values({
        organization_id: orgA.id,
        slug: "so-escrita-b2",
        name: "Só escrita (B2)",
        job_role: "Teste",
        capabilities: JSON.stringify(["business.write"]),
        is_system: false,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await getMigratorDb()
      .updateTable("users")
      .set({ permission_profile_id: soEscrita.id })
      .where("id", "=", semReassign.id)
      .execute();
    preVendas = await reg(await createSyntheticUser(orgA, "prevendas@b2.cmcrm", "member"), orgA);
    await assignProfileBySlug(orgA, preVendas.id, "pre-vendas");
    visualizador = await reg(await createSyntheticUser(orgA, "viz@b2.cmcrm", "member"), orgA);
    await assignProfileBySlug(orgA, visualizador.id, "visualizador");
    donoAtivo = await reg(await createSyntheticUser(orgA, "dono@b2.cmcrm", "member"), orgA);
    donoOutroTenant = await reg(
      await createSyntheticUser(orgB, "foreign@b2.cmcrm", "member"),
      orgB,
    );

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
        EconomicGroupsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(guardPorCabecalho)
      // Enriquecimento por CNPJ sai para a internet; "melhor esforço" por contrato, então o
      // teste o desliga em vez de depender da BrasilAPI.
      .overrideProvider(CnpjEnrichmentService)
      .useValue({ tryEnrich: async () => null })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    groups = app.get(EconomicGroupsService);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
    await closeTestDbConnections();
  });

  describe("(1) create — chamador: POST /companies", () => {
    it("dono de OUTRO tenant → 422 e nada é criado", async () => {
      const res = await http()
        .post("/companies")
        .set(as(executivo))
        .send({ name: "Conta dono de outro tenant", ownerUserId: donoOutroTenant.id });
      expect(res.status).toBe(422);
      expect(res.body.message).toMatch(/usuário ativo desta organização/);
      const n = await getMigratorDb()
        .selectFrom("companies")
        .select(["id"])
        .where("organization_id", "=", orgA.id)
        .where("name", "=", "Conta dono de outro tenant")
        .execute();
      expect(n).toHaveLength(0);
    });

    it.each(["inativo", "removido", "convite-pendente"])(
      "dono com status %s → 422",
      async (status) => {
        const u = await usuarioComStatus(orgA, `${status}-create@b2.cmcrm`, status);
        const res = await http()
          .post("/companies")
          .set(as(executivo))
          .send({ name: `Conta dono ${status}`, ownerUserId: u.id });
        expect(res.status).toBe(422);
      },
    );

    it("dono ativo do mesmo tenant → 201 com o dono gravado; sem dono → 201 com dono nulo (executivo: o criador, CRM-B)", async () => {
      const comDono = await http()
        .post("/companies")
        .set(as(executivo))
        .send({ name: "Conta com dono", ownerUserId: donoAtivo.id });
      expect(comDono.status).toBe(201);
      expect(comDono.body.ownerUserId).toBe(donoAtivo.id);
      const semDono = await http()
        .post("/companies")
        .set(as(executivo))
        .send({ name: "Conta sem dono" });
      expect(semDono.status).toBe(201);
      // CRM-B: quem só enxerga o próprio registro vira o dono da conta que criou, senão ela
      // sumiria da lista dele. Perfil com visão ampla (admin) segue criando sem dono.
      expect(semDono.body.ownerUserId).toBe(executivo.id);
      const semDonoAdmin = await http()
        .post("/companies")
        .set(as(admin))
        .send({ name: "Conta sem dono do admin" });
      expect(semDonoAdmin.status).toBe(201);
      expect(semDonoAdmin.body.ownerUserId).toBeNull();
    });

    it("visualizador continua sem poder criar (403 do guard de escrita)", async () => {
      const res = await http().post("/companies").set(as(visualizador)).send({ name: "x" });
      expect(res.status).toBe(403);
    });
  });

  describe("(1b) create — chamador: EconomicGroupsService.createCompanyWithHoldingGroup", () => {
    const HOLDING = "11222333000181"; // CNPJ válido de teste
    it("dono inválido na empresa → 422 e a holding NÃO é criada", async () => {
      await expect(
        groups.createCompanyWithHoldingGroup(tenantOf(orgA, executivo), executivo.email, {
          company: { name: "Filha com dono de fora", ownerUserId: donoOutroTenant.id },
          holdingCnpj: HOLDING,
          holdingName: "Holding Teste B2",
          groupName: "Grupo Teste B2",
        }),
      ).rejects.toMatchObject({ status: 422 });
      const holding = await getMigratorDb()
        .selectFrom("companies")
        .select(["id"])
        .where("organization_id", "=", orgA.id)
        .where("name", "=", "Holding Teste B2")
        .execute();
      expect(holding).toHaveLength(0);
    });

    it("dono válido: a empresa recebe o dono; a holding criada pelo executivo nasce dele (CRM-B)", async () => {
      const out = await groups.createCompanyWithHoldingGroup(
        tenantOf(orgA, executivo),
        executivo.email,
        {
          company: { name: "Filha com dono válido", ownerUserId: donoAtivo.id },
          holdingCnpj: HOLDING,
          holdingName: "Holding Teste B2",
          groupName: "Grupo Teste B2",
        },
      );
      expect(await donoDe(out.company.id)).toBe(donoAtivo.id);
      expect(await donoDe(out.holdingCompanyId)).toBe(executivo.id);
    });
  });

  describe("(2)(3)(4) update — troca de dono", () => {
    it("conta COM dono, perfil sem `reassign` → 403 e o dono NÃO muda (re-SELECT)", async () => {
      const id = await criarConta(orgA, "Conta com dono 1", donoAtivo.id);
      const res = await http()
        .patch(`/companies/${id}`)
        .set(as(semReassign))
        .send({ ownerUserId: executivo.id });
      expect(res.status).toBe(403);
      expect(await donoDe(id)).toBe(donoAtivo.id);
    });

    it("limpar o dono (null) de conta com dono também exige `reassign`: 403 sem, 200 com", async () => {
      const id = await criarConta(orgA, "Conta com dono 2", donoAtivo.id);
      const negado = await http()
        .patch(`/companies/${id}`)
        .set(as(semReassign))
        .send({ ownerUserId: null });
      expect(negado.status).toBe(403);
      expect(await donoDe(id)).toBe(donoAtivo.id);
      const ok = await http()
        .patch(`/companies/${id}`)
        .set(as(preVendas))
        .send({ ownerUserId: null });
      expect(ok.status).toBe(200);
      expect(ok.body.ownerUserId).toBeNull();
      expect(await donoDe(id)).toBeNull();
    });

    it("com `reassign` (executivo) troca o dono → 200; org_admin sempre passa", async () => {
      // CRM-B: o executivo só edita conta que é dele; a conta de outro dono é 404.
      const alheia = await criarConta(orgA, "Conta com dono 3 alheia", donoAtivo.id);
      const negado = await http()
        .patch(`/companies/${alheia}`)
        .set(as(executivo))
        .send({ ownerUserId: executivo.id });
      expect(negado.status).toBe(404);
      expect(await donoDe(alheia)).toBe(donoAtivo.id);
      const id = await criarConta(orgA, "Conta com dono 3", executivo.id);
      const r1 = await http()
        .patch(`/companies/${id}`)
        .set(as(executivo))
        .send({ ownerUserId: donoAtivo.id });
      expect(r1.status).toBe(200);
      expect(await donoDe(id)).toBe(donoAtivo.id);
      await getMigratorDb()
        .updateTable("companies")
        .set({ owner_user_id: donoAtivo.id })
        .where("id", "=", id)
        .execute();
      const r2 = await http()
        .patch(`/companies/${id}`)
        .set(as(admin))
        .send({ ownerUserId: donoAtivo.id });
      expect(r2.status).toBe(200);
      expect(await donoDe(id)).toBe(donoAtivo.id);
    });

    it("atribuir conta SEM dono basta `business.write` (sem reassign) → 200", async () => {
      const id = await criarConta(orgA, "Conta sem dono 1", null);
      const res = await http()
        .patch(`/companies/${id}`)
        .set(as(semReassign))
        .send({ ownerUserId: donoAtivo.id });
      expect(res.status).toBe(200);
      expect(await donoDe(id)).toBe(donoAtivo.id);
    });

    it("novo dono de outro tenant / inativo → 422 (também no PATCH de hoje, regressão do AN1)", async () => {
      const id = await criarConta(orgA, "Conta sem dono 2", executivo.id);
      const fora = await http()
        .patch(`/companies/${id}`)
        .set(as(executivo))
        .send({ ownerUserId: donoOutroTenant.id });
      expect(fora.status).toBe(422);
      const inativo = await usuarioComStatus(orgA, "inativo-upd@b2.cmcrm", "inativo");
      const r = await http()
        .patch(`/companies/${id}`)
        .set(as(executivo))
        .send({ ownerUserId: inativo.id });
      expect(r.status).toBe(422);
      expect(await donoDe(id)).toBe(executivo.id);
    });

    it("editar OUTRO campo de conta cujo dono é inativo → 200 (não revalida); reenviar o mesmo dono também", async () => {
      const inativo = await usuarioComStatus(orgA, "inativo-dono@b2.cmcrm", "inativo");
      const id = await criarConta(orgA, "Conta dono inativo", inativo.id);
      const outro = await http()
        .patch(`/companies/${id}`)
        .set(as(semReassign))
        .send({ sector: "Tecnologia" });
      expect(outro.status).toBe(200);
      const igual = await http()
        .patch(`/companies/${id}`)
        .set(as(semReassign))
        .send({ ownerUserId: inativo.id, sector: "Varejo" });
      expect(igual.status).toBe(200);
      expect(await donoDe(id)).toBe(inativo.id);
    });

    it("sem corrida: dois atribuem a mesma conta sem dono ao mesmo tempo → um 200, o outro 403 (sem sobrescrever)", async () => {
      const id = await criarConta(orgA, "Conta corrida update", null);
      const [a, b] = await Promise.all([
        http().patch(`/companies/${id}`).set(as(semReassign)).send({ ownerUserId: donoAtivo.id }),
        http().patch(`/companies/${id}`).set(as(semReassign)).send({ ownerUserId: executivo.id }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 403]);
      const vencedor = a.status === 200 ? donoAtivo.id : executivo.id;
      expect(await donoDe(id)).toBe(vencedor);
    });
  });

  describe("(5) card — PATCH /companies/sem-dono/:id/dono", () => {
    it("sem `queue` (pré-vendas) → 403; visualizador → 403; nada muda", async () => {
      const id = await criarConta(orgA, "Card sem queue", null);
      const pv = await http()
        .patch(`/companies/sem-dono/${id}/dono`)
        .set(as(preVendas))
        .send({ ownerUserId: donoAtivo.id });
      expect(pv.status).toBe(403);
      const vz = await http()
        .patch(`/companies/sem-dono/${id}/dono`)
        .set(as(visualizador))
        .send({ ownerUserId: donoAtivo.id });
      expect(vz.status).toBe(403);
      expect(await donoDe(id)).toBeNull();
    });

    it("com `queue` (executivo) → 200; a rota NÃO cai em `:id`; a auditoria registra a troca", async () => {
      const id = await criarConta(orgA, "Card ok", null);
      const res = await http()
        .patch(`/companies/sem-dono/${id}/dono`)
        .set(as(executivo))
        .send({ ownerUserId: donoAtivo.id });
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(id);
      expect(res.body.ownerUserId).toBe(donoAtivo.id);
      const audit = await getMigratorDb()
        .selectFrom("audit_log")
        .select(["action", "changes"])
        .where("organization_id", "=", orgA.id)
        .where("entity_id", "=", id)
        .where("action", "=", "update")
        .execute();
      expect(JSON.stringify(audit)).toContain(donoAtivo.id);
    });

    it("conta que já tem dono → 409 e o dono não muda", async () => {
      const id = await criarConta(orgA, "Card já tem dono", donoAtivo.id);
      const res = await http()
        .patch(`/companies/sem-dono/${id}/dono`)
        .set(as(executivo))
        .send({ ownerUserId: executivo.id });
      expect(res.status).toBe(409);
      expect(await donoDe(id)).toBe(donoAtivo.id);
    });

    it("corrida: duas chamadas simultâneas → uma 200 e uma 409", async () => {
      const id = await criarConta(orgA, "Card corrida", null);
      const [a, b] = await Promise.all([
        http()
          .patch(`/companies/sem-dono/${id}/dono`)
          .set(as(executivo))
          .send({ ownerUserId: donoAtivo.id }),
        http()
          .patch(`/companies/sem-dono/${id}/dono`)
          .set(as(admin))
          .send({ ownerUserId: executivo.id }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
    });

    it("dono de outro tenant / inativo → 422; conta arquivada → 409; id inexistente → 404; id não-UUID → 400", async () => {
      const id = await criarConta(orgA, "Card validações", null);
      const fora = await http()
        .patch(`/companies/sem-dono/${id}/dono`)
        .set(as(executivo))
        .send({ ownerUserId: donoOutroTenant.id });
      expect(fora.status).toBe(422);
      const arquivada = await criarConta(orgA, "Card arquivada", null, { archived: true });
      const arq = await http()
        .patch(`/companies/sem-dono/${arquivada}/dono`)
        .set(as(executivo))
        .send({ ownerUserId: donoAtivo.id });
      expect(arq.status).toBe(409);
      const nao = await http()
        .patch(`/companies/sem-dono/00000000-0000-4000-8000-000000000000/dono`)
        .set(as(executivo))
        .send({ ownerUserId: donoAtivo.id });
      expect(nao.status).toBe(404);
      const ruim = await http()
        .patch(`/companies/sem-dono/abc/dono`)
        .set(as(executivo))
        .send({ ownerUserId: donoAtivo.id });
      expect(ruim.status).toBe(400);
      expect(await donoDe(id)).toBeNull();
    });
  });

  describe("(6) GET /companies?semDono=true", () => {
    it("devolve só contas sem dono e não arquivadas", async () => {
      const semDono = await criarConta(orgA, "Lista sem dono", null);
      const comDono = await criarConta(orgA, "Lista com dono", donoAtivo.id);
      const arquivada = await criarConta(orgA, "Lista arquivada sem dono", null, {
        archived: true,
      });
      const res = await http().get("/companies?semDono=true").set(as(executivo));
      expect(res.status).toBe(200);
      const ids = (res.body as { id: string; ownerUserId: string | null }[]).map((c) => c.id);
      expect(ids).toContain(semDono);
      expect(ids).not.toContain(comDono);
      expect(ids).not.toContain(arquivada);
      expect(
        (res.body as { ownerUserId: string | null }[]).every((c) => c.ownerUserId === null),
      ).toBe(true);
      // `includeArchived` não reabre a fila: arquivada nunca é "conta sem dono" a atender.
      const comArquivadas = await http()
        .get("/companies?semDono=true&includeArchived=true")
        .set(as(executivo));
      expect((comArquivadas.body as { id: string }[]).map((c) => c.id)).not.toContain(arquivada);
    });
  });

  describe("(7) isolamento entre organizações", () => {
    it("conta da org A não aparece na fila da org B e não é atribuível por usuário da org B", async () => {
      const execB = await reg(await createSyntheticUser(orgB, "exec-b@b2.cmcrm", "member"), orgB);
      await assignProfileBySlug(orgB, execB.id, "executivo-comercial");
      const contaA = await criarConta(orgA, "Isolamento conta A", null);
      const lista = await http().get("/companies?semDono=true").set(as(execB));
      expect((lista.body as { id: string }[]).map((c) => c.id)).not.toContain(contaA);
      const card = await http()
        .patch(`/companies/sem-dono/${contaA}/dono`)
        .set(as(execB))
        .send({ ownerUserId: execB.id });
      expect(card.status).toBe(404);
      const patch = await http()
        .patch(`/companies/${contaA}`)
        .set(as(execB))
        .send({ ownerUserId: execB.id });
      expect(patch.status).toBe(404);
      expect(await donoDe(contaA)).toBeNull();
    });
  });
});
