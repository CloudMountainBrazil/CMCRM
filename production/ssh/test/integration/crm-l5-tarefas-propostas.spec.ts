import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { TasksModule } from "../../src/modules/tasks/tasks.module.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticProduct,
  createSyntheticTask,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-L5 — tarefas e propostas. Itens 1 (ação ao vendedor duplicava), 3 (item "Virou Proposta vN"
 * não voltava no descarte) e 4 (sócio candidato sobrava ao apagar o CNPJ). O item 2 (editar o texto
 * da tarefa) é de tela: `TasksPage.edicao.test.tsx`. Nenhuma chamada de rede.
 */
afterAll(async () => {
  await closeTestDbConnections();
});

async function montarApp(
  org: SyntheticOrg,
  user: SyntheticUser,
  modulo: unknown,
  extra?: (
    b: ReturnType<typeof Test.createTestingModule>,
  ) => ReturnType<typeof Test.createTestingModule>,
) {
  const guard = {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
      req.authClaims = { email: user.email, sub: user.id };
      return true;
    },
  };
  let builder = Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      modulo as never,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(guard);
  if (extra) builder = extra(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(
    new AllExceptionsFilter({ setContext: vi.fn(), error: vi.fn(), warn: vi.fn() } as never),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

// ─── Item 1 — o mesmo pedido de "ação ao vendedor" cria UMA tarefa ───────────────────────────
describe("CRM-L5 item 1: POST /tasks idempotente", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let outro: SyntheticUser;
  let app: NestFastifyApplication;
  const http = () => request(app.getHttpAdapter().getInstance().server);

  beforeAll(async () => {
    org = await createSyntheticOrg("l5-tarefa");
    user = await createSyntheticUser(org, "admin@l5-tarefa.cmcrm", "org_admin");
    outro = await createSyntheticUser(org, "outro@l5-tarefa.cmcrm", "org_admin");
    app = await montarApp(org, user, TasksModule);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
  });

  const contar = async (titulo: string) =>
    Number(
      (
        await getMigratorDb()
          .selectFrom("tasks")
          .select((eb) => eb.fn.countAll<number>().as("n"))
          .where("organization_id", "=", org.id)
          .where("title", "=", titulo)
          .executeTakeFirstOrThrow()
      ).n,
    );

  it("(a) reenvio sequencial e pedidos simultâneos com a mesma chave: uma tarefa, mesma resposta", async () => {
    const clientRequestId = "6f0d2a52-6c1f-4f55-9d0e-0b1c2d3e4f50";
    const corpo = { title: "Ação L5 — A", priority: "media", origin: "manual", clientRequestId };
    const primeira = await http().post("/tasks").send(corpo);
    expect(primeira.status).toBe(201);
    const repetida = await http().post("/tasks").send(corpo);
    expect(repetida.status).toBe(201);
    expect(repetida.body.id).toBe(primeira.body.id);

    const paralelo = {
      ...corpo,
      title: "Ação L5 — B",
      clientRequestId: "7a1e3b63-7d2a-4a66-8e1f-1c2d3e4f5a61",
    };
    const respostas = await Promise.all(
      [1, 2, 3, 4].map(() => http().post("/tasks").send(paralelo)),
    );
    expect(respostas.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(new Set(respostas.map((r) => r.body.id)).size).toBe(1);

    expect(await contar("Ação L5 — A")).toBe(1);
    expect(await contar("Ação L5 — B")).toBe(1);
  });

  it("(b) chaves diferentes e pedido sem chave continuam criando tarefas distintas; a chave é de quem criou", async () => {
    const base = { title: "Ação L5 — C", origin: "manual" };
    await http()
      .post("/tasks")
      .send({ ...base, clientRequestId: "8b2f4c74-8e3b-4b77-9f2a-2d3e4f5a6b72" });
    await http()
      .post("/tasks")
      .send({ ...base, clientRequestId: "9c3a5d85-9f4c-4c88-8a3b-3e4f5a6b7c83" });
    await http().post("/tasks").send(base);
    await http().post("/tasks").send(base);
    expect(await contar("Ação L5 — C")).toBe(4);

    // a mesma chave por OUTRO autor não colide: o índice é (organização, autor, chave)
    const db = getMigratorDb();
    const chave = "ad4b6e96-a05d-4d99-9b4c-4f5a6b7c8d94";
    await db
      .insertInto("tasks")
      .values({
        organization_id: org.id,
        title: "Ação L5 — D",
        created_by_user_id: outro.id,
        client_request_id: chave,
      } as never)
      .execute();
    const minha = await http()
      .post("/tasks")
      .send({ title: "Ação L5 — D", clientRequestId: chave });
    expect(minha.status).toBe(201);
    expect(await contar("Ação L5 — D")).toBe(2);
  });
});

// ─── Item 3 — descartar a proposta vN devolve os itens que viraram vN ────────────────────────
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-l5-${Date.now()}-${++contador}-abcdef`;

describe("CRM-L5 item 3: descarte da proposta devolve o item ao rascunho", () => {
  let org: SyntheticOrg;
  let dono: SyntheticUser;
  let companyId: string;
  let inbound: PresalesInboundService;
  const db = () => getMigratorDb();

  beforeAll(async () => {
    org = await createSyntheticOrg("l5-disc");
    dono = await createSyntheticUser(org, "dono@l5-disc.test", "member");
    companyId = await createSyntheticCompany(org, "Empresa L5");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
        PresalesModule,
      ],
    }).compile();
    inbound = moduleRef.get(PresalesInboundService);
  }, 60000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
  });

  async function cenario(ref: string) {
    const stage = await createSyntheticPipelineStage(org);
    const op = await createSyntheticOpportunity(org, companyId, stage, `Projeto ${ref}`);
    await db()
      .updateTable("opportunities")
      .set({ owner_user_id: dono.id } as never)
      .where("id", "=", op)
      .execute();
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: op,
        company_id: companyId,
        demand_ref: ref,
        sequence: 1,
        idempotency_key: `idem-${ref}`,
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: `Projeto ${ref}` } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    const produtos: { id: string; code: string; rascunho: string }[] = [];
    for (const n of [1, 2]) {
      const id = await createSyntheticProduct(org, `Produto ${ref}-${n}`, "100.00");
      const { code } = await db()
        .selectFrom("products")
        .select("code")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      const r = await db()
        .insertInto("opportunity_products")
        .values({
          organization_id: org.id,
          opportunity_id: op,
          product_id: id,
          quantity: 1,
          estimated_price: "100.00",
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow();
      produtos.push({ id, code, rascunho: r.id });
    }
    return { op, produtos };
  }

  const proposta = (id: string, version: number, code: string) => ({
    presales_proposal_id: id,
    version,
    status: "draft",
    proposal_type: "commercial",
    total_value: 500,
    currency: "BRL",
    items: [
      {
        code,
        description: `Item v${version}`,
        quantity: 1,
        unit_price: 500,
        discount_percent: 0,
        line_total: 500,
      },
    ],
  });

  const marca = async (rascunho: string) =>
    await db()
      .selectFrom("opportunity_products")
      .select(["promoted_proposal_id as proposta", "promoted_at as em"])
      .where("id", "=", rascunho)
      .executeTakeFirstOrThrow();

  it("descartar v2: o item que virou v2 volta a rascunho; o que virou v1 continua v1", async () => {
    const ref = "dem-l5-a";
    const { produtos } = await cenario(ref);
    const v1 = await inbound.registrarProposta(
      par,
      ref,
      chave(),
      proposta("prop_l5", 1, produtos[0].code),
    );
    const v2 = await inbound.registrarProposta(
      par,
      ref,
      chave(),
      proposta("prop_l5", 2, produtos[1].code),
    );
    expect([v1.status, v2.status]).toEqual([201, 201]);
    const idV1 = (await marca(produtos[0].rascunho)).proposta;
    const idV2 = (await marca(produtos[1].rascunho)).proposta;
    expect(idV1).not.toBeNull();
    expect(idV2).not.toBeNull();
    expect(idV1).not.toBe(idV2);

    const r = await inbound.registrarEvento(par, ref, chave(), {
      event: "proposal_discarded",
      occurred_at: new Date().toISOString(),
      is_milestone: false,
      details: { presales_proposal_id: "prop_l5", version: 2 },
    });
    expect(r.status).toBe(202);

    const depoisV2 = await marca(produtos[1].rascunho);
    expect(depoisV2.proposta).toBeNull();
    expect(depoisV2.em).toBeNull();
    expect((await marca(produtos[0].rascunho)).proposta).toBe(idV1);
    // a proposta descartada continua existindo (marcada, não apagada)
    const prop = await db()
      .selectFrom("proposals")
      .select("presales_discarded_at as d")
      .where("id", "=", idV2!)
      .executeTakeFirstOrThrow();
    expect(prop.d).not.toBeNull();
  });
});

// ─── Item 4 — apagar o CNPJ leva o sócio candidato que nunca foi usado ───────────────────────
describe("CRM-L5 item 4: sócios candidatos saem com o CNPJ, só se nunca usados", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let app: NestFastifyApplication;
  const http = () => request(app.getHttpAdapter().getInstance().server);
  const db = () => getMigratorDb();

  beforeAll(async () => {
    org = await createSyntheticOrg("l5-socios");
    user = await createSyntheticUser(org, "admin@l5-socios.cmcrm", "org_admin");
    app = await montarApp(org, user, CompaniesModule, (b) =>
      b.overrideProvider(CnpjEnrichmentService).useValue({ tryEnrich: async () => null }),
    );
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
  });

  async function socio(empresa: string, nome: string, over: Record<string, unknown> = {}) {
    const row = await db()
      .insertInto("people")
      .values({
        organization_id: org.id,
        name: nome,
        title: "Sócio-Administrador",
        enrichment_source: "brasilapi",
        ...over,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    await db()
      .insertInto("company_people")
      .values({
        organization_id: org.id,
        company_id: empresa,
        person_id: row.id,
        link_type: "socio",
      } as never)
      .execute();
    return row.id;
  }

  const existe = async (id: string) =>
    (await db().selectFrom("people").select("id").where("id", "=", id).executeTakeFirst()) !==
    undefined;
  const vinculada = async (empresa: string, id: string) =>
    (await db()
      .selectFrom("company_people")
      .select("person_id")
      .where("company_id", "=", empresa)
      .where("person_id", "=", id)
      .executeTakeFirst()) !== undefined;

  it("apagar o CNPJ: remove vínculo e pessoa não usada; quem tem uso (ou foi digitado) fica intacto; trocar também limpa", async () => {
    const stage = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, "Empresa dos sócios", {
      taxId: "33.000.167/0001-01",
    });
    const outraEmpresa = await createSyntheticCompany(org, "Outra empresa");
    const op = await createSyntheticOpportunity(org, empresa, stage, "Oportunidade dos sócios");

    const livre = await socio(empresa, "SÓCIO LIVRE");
    const confirmado = await socio(empresa, "SÓCIO CONFIRMADO");
    await db()
      .insertInto("opportunity_stakeholders")
      .values({ organization_id: org.id, opportunity_id: op, person_id: confirmado } as never)
      .execute();
    const comTarefa = await socio(empresa, "SÓCIO COM TAREFA");
    await createSyntheticTask(org, { title: "Ligar para o sócio", personId: comTarefa });
    const comAtividade = await socio(empresa, "SÓCIO COM ATIVIDADE");
    await db()
      .insertInto("activities")
      .values({
        organization_id: org.id,
        person_id: comAtividade,
        kind: "nota",
        subject: "Conversa",
      } as never)
      .execute();
    const emOutra = await socio(empresa, "SÓCIO EM OUTRA EMPRESA");
    await db()
      .insertInto("company_people")
      .values({ organization_id: org.id, company_id: outraEmpresa, person_id: emOutra } as never)
      .execute();
    const digitado = await socio(empresa, "SÓCIO COM E-MAIL", { emails: ["socio@exemplo.com.br"] });
    const manual = await createSyntheticPerson(org, "PESSOA MANUAL");
    await db()
      .insertInto("company_people")
      .values({
        organization_id: org.id,
        company_id: empresa,
        person_id: manual,
        link_type: "funcionario",
      } as never)
      .execute();

    const res = await http().patch(`/companies/${empresa}`).send({ taxId: "" });
    expect(res.status).toBe(200);

    expect(await existe(livre)).toBe(false);
    expect(await vinculada(empresa, livre)).toBe(false);
    for (const id of [confirmado, comTarefa, comAtividade, emOutra, digitado, manual]) {
      expect(await existe(id)).toBe(true);
      expect(await vinculada(empresa, id)).toBe(true);
    }
  });

  it("trocar o CNPJ por outro também leva o sócio não usado; editar sem mexer no CNPJ não leva", async () => {
    const empresa = await createSyntheticCompany(org, "Empresa que troca", {
      taxId: "33.000.167/0001-01",
    });
    const livre = await socio(empresa, "SÓCIO LIVRE 2");
    const edit = await http().patch(`/companies/${empresa}`).send({ sector: "Energia" });
    expect(edit.status).toBe(200);
    expect(await existe(livre)).toBe(true);
    const troca = await http().patch(`/companies/${empresa}`).send({ taxId: "11.222.333/0001-81" });
    expect(troca.status).toBe(200);
    expect(await existe(livre)).toBe(false);
  });
});
