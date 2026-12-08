import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-F3N (07/12/2026, decisão do dono: "Avisar os admins"). Quando o CMPCP cria a oportunidade
 * no CMCRM (`criarOportunidade`, F3), cada administrador ATIVO da organização recebe UM aviso no
 * sino. Depois disso, os marcos da demanda espelho (sem remetente) vão ao DONO ATUAL da
 * oportunidade; só sem dono vão aos administradores.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-f3n-${Date.now()}-${++contador}-abcdef`;
const TITULO = (nome: string) =>
  `Nova oportunidade vinda do PreSales: ${nome} — atribua um responsável`;

describe("CRM-F3N — aviso da oportunidade criada pelo PreSales", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let admin1: SyntheticUser;
  let admin2: SyntheticUser;
  let adminInativo: SyntheticUser;
  let vendedor: SyntheticUser;
  let dono: SyntheticUser;
  let adminOutraOrg: SyntheticUser;
  let companyId: string;
  let inbound: PresalesInboundService;
  const db = () => getMigratorDb();

  const avisos = (userId: string, like = "%") =>
    db()
      .selectFrom("notifications")
      .select(["title", "route", "kind", "source_table", "source_id"])
      .where("user_id", "=", userId)
      .where("title", "like", like)
      .execute();

  async function criar(nome: string, key = chave()) {
    const r = await inbound.criarOportunidade(par, org.id, key, {
      crm_company_id: companyId,
      name: nome,
      presales_project_id: `p-${nome}`,
    });
    expect(r.status).toBe(201);
    return r.corpo as { crm_opportunity_id: string; demand_ref: string };
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-f3n");
    outra = await createSyntheticOrg("crm-f3n-outra");
    admin1 = await createSyntheticUser(org, "admin1@f3n.test", "org_admin");
    admin2 = await createSyntheticUser(org, "admin2@f3n.test", "org_admin");
    adminInativo = await createSyntheticUser(org, "inativo@f3n.test", "org_admin");
    await db()
      .updateTable("users")
      .set({ status: "inativo" } as never)
      .where("id", "=", adminInativo.id)
      .execute();
    vendedor = await createSyntheticUser(org, "vendedor@f3n.test", "member");
    dono = await createSyntheticUser(org, "dono@f3n.test", "member");
    adminOutraOrg = await createSyntheticUser(outra, "admin@outra.test", "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa F3N");

    // Elegibilidade da organização: ao menos uma demanda prévia (mesma semente do U-INT-06).
    const semente = await createSyntheticOpportunity(org, companyId, stage, "Semente F3N");
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: semente,
        company_id: companyId,
        demand_ref: "semente-f3n",
        sequence: 1,
        idempotency_key: "idem-semente-f3n",
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "semente" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();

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
  });

  afterAll(async () => {
    await deleteSyntheticOrg(outra.id);
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("(a) F3 cria a oportunidade: cada admin ativo recebe 1 aviso com o texto, ligado à fila", async () => {
    const nome = "PROJ-F3N-A";
    const criada = await criar(nome);
    for (const admin of [admin1, admin2]) {
      const recebidos = await avisos(admin.id, "Nova oportunidade%");
      expect(recebidos).toHaveLength(1);
      expect(recebidos[0]).toMatchObject({
        title: TITULO(nome),
        kind: "presales_demand",
        source_table: "presales_demands",
        route: "/app/opportunities/sem-dono",
      });
    }
    // o aviso aponta para a demanda espelho da oportunidade criada
    const demanda = await db()
      .selectFrom("presales_demands")
      .select("id")
      .where("demand_ref", "=", criada.demand_ref)
      .executeTakeFirstOrThrow();
    expect((await avisos(admin1.id, "Nova oportunidade%"))[0]?.source_id).toBe(demanda.id);
    // admin inativo não recebe
    expect(await avisos(adminInativo.id)).toHaveLength(0);
  });

  it("(b) reenvio da mesma chamada: nenhum aviso a mais", async () => {
    const nome = "PROJ-F3N-B";
    const key = chave();
    const primeira = await criar(nome, key);
    const antes = await avisos(admin1.id, `%${nome}%`);
    expect(antes).toHaveLength(1);
    const repetida = await criar(nome, key);
    expect(repetida.crm_opportunity_id).toBe(primeira.crm_opportunity_id);
    expect(await avisos(admin1.id, `%${nome}%`)).toHaveLength(1);
    expect(await avisos(admin2.id, `%${nome}%`)).toHaveLength(1);
  });

  it("(c) não-admin e admin de outra organização não recebem", async () => {
    await criar("PROJ-F3N-C");
    expect(await avisos(vendedor.id)).toHaveLength(0);
    expect(await avisos(dono.id)).toHaveLength(0);
    expect(await avisos(adminOutraOrg.id)).toHaveLength(0);
  });

  it("(d) F3 → atribuir dono → proposal_sent: o dono recebe e os admins não", async () => {
    const nome = "PROJ-F3N-D";
    const criada = await criar(nome);
    await db()
      .updateTable("opportunities")
      .set({ owner_user_id: dono.id } as never)
      .where("id", "=", criada.crm_opportunity_id)
      .execute();
    const r = await inbound.registrarEvento(par, criada.demand_ref, chave(), {
      event: "proposal_sent",
      occurred_at: new Date().toISOString(),
    });
    expect(r.status).toBe(202);
    const marco = `Proposta entregue pelo Pre-Sales: ${nome}`;
    const doDono = await avisos(dono.id, marco);
    expect(doDono).toHaveLength(1);
    expect(doDono[0]?.route).toBe(`/app/opportunities/${criada.crm_opportunity_id}?tab=propostas`);
    expect(await avisos(admin1.id, marco)).toHaveLength(0);
    expect(await avisos(admin2.id, marco)).toHaveLength(0);
  });

  it("(e) F3 sem atribuir → proposal_sent: os admins recebem", async () => {
    const nome = "PROJ-F3N-E";
    const criada = await criar(nome);
    const r = await inbound.registrarEvento(par, criada.demand_ref, chave(), {
      event: "proposal_sent",
      occurred_at: new Date().toISOString(),
    });
    expect(r.status).toBe(202);
    const marco = `Proposta entregue pelo Pre-Sales: ${nome}`;
    expect(await avisos(admin1.id, marco)).toHaveLength(1);
    expect(await avisos(admin2.id, marco)).toHaveLength(1);
    expect(await avisos(dono.id, marco)).toHaveLength(0);
    expect(await avisos(vendedor.id, marco)).toHaveLength(0);
  });
});
