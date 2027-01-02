import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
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
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMCRM-LOTE24: CBS e IBS como o CMPCP passou a mandar (entrega/PAR-IMPOSTOS-FORMATO.md). O CMPCP
 * aqui é SUBSTITUTO; os números são os da V2 fictícia de 01/03.
 */
const par = {} as VerifiedPair;

describe("LOTE24 — CBS e IBS por linha e no total", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let service: PresalesInboundService;
  let n = 0;

  beforeAll(async () => {
    org = await createSyntheticOrg("lote24-cbs");
    admin = await createSyntheticUser(org, "admin@lote24cbs.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa L24");
    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
      ],
    }).compile();
    service = ref.get(PresalesInboundService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function cenario(): Promise<{ opp: string; ref: string }> {
    n += 1;
    const opp = await createSyntheticOpportunity(org, companyId, stage, `L24 ${n}`);
    const ref = `dem-l24-${n}`;
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        company_id: companyId,
        demand_ref: ref,
        sequence: 1,
        idempotency_key: `idem-${ref}`,
        sent_by_user_id: admin.id,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "teste" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    return { opp, ref };
  }

  async function entregar(ref: string, extra: Record<string, unknown>, chave = `k-${ref}-${++n}`) {
    const r = await service.registrarProposta(par, ref, chave, {
      presales_proposal_id: `prop-${ref}`,
      version: 1,
      status: "sent",
      proposal_type: "commercial",
      total_value: 1000,
      currency: "BRL",
      items: [],
      ...extra,
    });
    return r.status;
  }

  const marca = "soma ao preco";
  const total = { marca, cbs: 4723.41, ibs: 45.42, ibs_uf: 22.71, ibs_mun: 22.71 };
  const porLinha = [
    { marca, cbs: 3338.27, ibs: 32.1, ibs_uf: 16.05, ibs_mun: 16.05 },
    { marca, cbs: 1302.38, ibs: 12.52, ibs_uf: 6.26, ibs_mun: 6.26 },
    { marca, cbs: 82.76, ibs: 0.8, ibs_uf: 0.4, ibs_mun: 0.4 },
  ];
  const valores = [43255.01, 16875.32, 1072.39];
  const itens = (ibs: ReadonlyArray<object | undefined> = porLinha) =>
    valores.map((v, i) => ({
      description: `Item ${i + 1}`,
      quantity: 1,
      unit_price: v,
      line_total: v,
      ...(ibs[i] ? { ibs_cbs: ibs[i] } : {}),
    }));
  const v2 = { total_value: 61202.72, taxes: { cbs: 4723.41, ibs: 45.42 }, ibs_cbs: total };

  async function lido(opp: string) {
    const p = await getMigratorDb()
      .selectFrom("proposals")
      .select(["id", "ibs_cbs", "total_value", "cbs_value"])
      .where("opportunity_id", "=", opp)
      .executeTakeFirstOrThrow();
    const linhas = await getMigratorDb()
      .selectFrom("proposal_items")
      .select(["ibs_cbs"])
      .where("proposal_id", "=", p.id)
      .orderBy("line_total", "desc")
      .execute();
    return { ...p, linhas: linhas.map((l) => l.ibs_cbs) };
  }

  it("grava o total e cada linha como vieram, sem somar nada ao preço", async () => {
    const c = await cenario();
    expect(await entregar(c.ref, { ...v2, items: itens() })).toBe(201);
    const p = await lido(c.opp);
    expect(p.ibs_cbs).toEqual(total);
    expect(p.linhas).toEqual(porLinha);
    expect(p.total_value).toBe("61202.72");
    const o = await getMigratorDb()
      .selectFrom("opportunities")
      .select("value")
      .where("id", "=", c.opp)
      .executeTakeFirstOrThrow();
    expect(o.value).toBe("61202.72");
  });

  it("CMPCP antigo, sem o campo: grava como antes e não inventa", async () => {
    const c = await cenario();
    expect(await entregar(c.ref, { total_value: 10, items: itens([]) })).toBe(201);
    const p = await lido(c.opp);
    expect(p.ibs_cbs).toBeNull();
    expect(p.linhas).toEqual([null, null, null]);
  });

  it("reentrega completa o que faltava, e a do CMPCP antigo não apaga", async () => {
    const c = await cenario();
    const antigo = { total_value: 61202.72, items: itens([]) };
    expect(await entregar(c.ref, antigo)).toBe(201);
    expect(await entregar(c.ref, { ...v2, items: itens() })).toBe(201);
    expect(await entregar(c.ref, antigo)).toBe(201);
    const p = await lido(c.opp);
    expect(p.ibs_cbs).toEqual(total);
    expect(p.linhas).toEqual(porLinha);
  });

  it("soma das linhas diferente do total: grava o que veio", async () => {
    const c = await cenario();
    const torto = { ...total, cbs: 1 };
    expect(await entregar(c.ref, { ...v2, ibs_cbs: torto, items: itens() })).toBe(201);
    const p = await lido(c.opp);
    expect(p.ibs_cbs).toEqual(torto);
    expect(p.linhas).toEqual(porLinha);
  });

  it("versão já enviada não aceita outro CBS, no total nem numa linha", async () => {
    const c = await cenario();
    expect(await entregar(c.ref, { ...v2, items: itens() })).toBe(201);
    const outraLinha = [{ ...porLinha[0]!, cbs: 1 }, porLinha[1]!, porLinha[2]!];
    expect(await entregar(c.ref, { ...v2, items: itens(outraLinha) })).toBe(409);
    const outro = { ...total, marca: "informativo" };
    expect(await entregar(c.ref, { ...v2, ibs_cbs: outro, items: itens() })).toBe(409);
    const p = await lido(c.opp);
    expect(p.ibs_cbs).toEqual(total);
    expect(p.linhas).toEqual(porLinha);
  });

  it("antes do envio ao cliente o valor novo substitui", async () => {
    const c = await cenario();
    const rascunho = { ...v2, status: "approved", items: itens() };
    expect(await entregar(c.ref, rascunho)).toBe(201);
    const outraLinha = [{ ...porLinha[0]!, cbs: 1 }, porLinha[1]!, porLinha[2]!];
    expect(await entregar(c.ref, { ...rascunho, items: itens(outraLinha) })).toBe(201);
    expect((await lido(c.opp)).linhas).toEqual(outraLinha);
  });

  it("marca desconhecida, valor negativo ou ausente são recusados", async () => {
    const c = await cenario();
    for (const ruim of [
      { ...total, marca: "talvez" },
      { ...total, cbs: -1 },
      { marca, cbs: 1 },
    ]) {
      expect(await entregar(c.ref, { total_value: 10, ibs_cbs: ruim })).toBeGreaterThanOrEqual(400);
    }
  });
});
