import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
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
 * CRM-VIDEO2 (D4). O CMPCP identifica quem assumiu o projeto em `actor`/`owner`. Quando esse id
 * (`crm_user_id`: o usuário do CRM ou a conta do CMIaM) é de usuário desta organização, a pessoa
 * vira o Pré-vendas da oportunidade — inclusive quando o evento chega DEPOIS da criação.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-video2-${Date.now()}-${++contador}-abcdef`;

describe("CRM-VIDEO2 D4 — quem assume no CMPCP vira Pré-vendas da oportunidade", () => {
  let org: SyntheticOrg;
  let rafael: SyntheticUser;
  let outro: SyntheticUser;
  let companyId: string;
  let inbound: PresalesInboundService;
  const contaCmiam = randomUUID();
  const db = () => getMigratorDb();

  const presalesDe = async (id: string) =>
    (
      await db()
        .selectFrom("opportunities")
        .select("presales_user_id")
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).presales_user_id;

  async function criar(nome: string) {
    const r = await inbound.criarOportunidade(par, org.id, chave(), {
      crm_company_id: companyId,
      name: nome,
      presales_project_id: `p-${nome}`,
    });
    expect(r.status).toBe(201);
    return r.corpo as { crm_opportunity_id: string; demand_ref: string };
  }

  const evento = (demand: string, event: string, ator: Record<string, string>) =>
    inbound.registrarEvento(par, demand, chave(), {
      event,
      occurred_at: new Date().toISOString(),
      actor: ator,
    });

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-video2");
    rafael = await createSyntheticUser(org, "rafael@video2.test", "member");
    outro = await createSyntheticUser(org, "outro@video2.test", "member");
    await db()
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: rafael.id,
        external_id: contaCmiam,
        status: "active",
      } as never)
      .execute();
    const stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa VIDEO2");
    const semente = await createSyntheticOpportunity(org, companyId, stage, "Semente VIDEO2");
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: semente,
        company_id: companyId,
        demand_ref: "semente-video2",
        sequence: 1,
        idempotency_key: "idem-semente-video2",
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
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("assigned com a conta do CMIaM (crm_user_id) grava o Pré-vendas depois da criação", async () => {
    const c = await criar("VIDEO2-A");
    expect(await presalesDe(c.crm_opportunity_id)).toBeNull();
    const r = await evento(c.demand_ref, "assigned", {
      name: "Rafael",
      presales_user_id: "u_0af1becac14331e4",
      crm_user_id: contaCmiam,
    });
    expect(r.status).toBe(202);
    expect(await presalesDe(c.crm_opportunity_id)).toBe(rafael.id);
  });

  it("assigned com o id do usuário do CRM também vale; reassigned troca o engenheiro", async () => {
    const c = await criar("VIDEO2-B");
    await evento(c.demand_ref, "assigned", { name: "Rafael", crm_user_id: rafael.id });
    expect(await presalesDe(c.crm_opportunity_id)).toBe(rafael.id);
    await evento(c.demand_ref, "reassigned", { name: "Outro", crm_user_id: outro.id });
    expect(await presalesDe(c.crm_opportunity_id)).toBe(outro.id);
  });

  it("sem crm_user_id (só o id do CMPCP) nada é inventado: continua sem Pré-vendas", async () => {
    const c = await criar("VIDEO2-C");
    await evento(c.demand_ref, "assigned", {
      name: "Rafael",
      presales_user_id: "u_0af1becac14331e4",
    });
    expect(await presalesDe(c.crm_opportunity_id)).toBeNull();
  });

  it("id desconhecido ou de outra conta não grava nada", async () => {
    const c = await criar("VIDEO2-D");
    await evento(c.demand_ref, "assigned", { name: "X", crm_user_id: randomUUID() });
    expect(await presalesDe(c.crm_opportunity_id)).toBeNull();
  });
});
