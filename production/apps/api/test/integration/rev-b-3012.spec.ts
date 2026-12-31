import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule, KYSELY_DB } from "../../src/db/db.module.js";
import { vincularLeadAoCertame } from "../../src/modules/leads/bid-link.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import { situacaoDoCertame } from "../../src/modules/radar/lembretes.js";
import { ParesService } from "../../src/modules/radar/pares.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** CMCRM-REV-B: junção de certames (M1, M2, B3) e a ordem da origem (`changed_at`, cadeia). */
let org: SyntheticOrg;
let admin: SyntheticUser;
let vendedor: SyntheticUser;
let outro: SyntheticUser;
let stage: SyntheticPipelineStage;
let companyId: string;
let app: Kysely<Database>;
let pares: ParesService;
let inbound: PresalesInboundService;
let n = 0;
const db = () => getMigratorDb();

beforeAll(async () => {
  org = await createSyntheticOrg("crm-revb");
  admin = await createSyntheticUser(org, "admin@revb.test", "org_admin");
  vendedor = await createSyntheticUser(org, "vendedor@revb.test", "member");
  outro = await createSyntheticUser(org, "outro@revb.test", "member");
  stage = await createSyntheticPipelineStage(org);
  companyId = await createSyntheticCompany(org, "Empresa REVB");
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      PresalesInboundModule,
    ],
    providers: [ParesService],
  }).compile();
  app = moduleRef.get(KYSELY_DB);
  pares = moduleRef.get(ParesService);
  inbound = moduleRef.get(PresalesInboundService);
});

afterAll(async () => {
  await deleteSyntheticOrg(org.id);
  await closeTestDbConnections();
});

async function certame(criadoEm: string, lead?: { arquivado?: boolean; dono?: string }) {
  const i = ++n;
  const { id } = await db()
    .insertInto("bids")
    .values({
      organization_id: org.id,
      agency_name: `Órgão ${i}`,
      process: `${i}/2030`,
      number: `${i}`,
      year: 2030,
      created_at: criadoEm,
    } as never)
    .returning("id")
    .executeTakeFirstOrThrow();
  let leadId: string | null = null;
  if (lead) {
    leadId = (
      await db()
        .insertInto("leads")
        .values({
          organization_id: org.id,
          origin: "site",
          owner_user_id: lead.dono ?? vendedor.id,
          archived_at: lead.arquivado ? new Date().toISOString() : null,
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    await db()
      .insertInto("bid_leads")
      .values({ organization_id: org.id, bid_id: id, lead_id: leadId })
      .execute();
  }
  return { id, leadId };
}

async function duvida(a: string, b: string) {
  return (
    await db()
      .insertInto("bid_doubts")
      .values({ organization_id: org.id, bid_id: a, other_bid_id: b })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
}

const lead = (id: string) =>
  db().selectFrom("leads").select("archived_at").where("id", "=", id).executeTakeFirstOrThrow();
const lembrete = (bid: string) =>
  db()
    .selectFrom("bid_reminders")
    .select(["due_at", "manual", "state"])
    .where("bid_id", "=", bid)
    .where("kind", "=", "proposta")
    .executeTakeFirst();

describe("juntar certames", () => {
  it.each([
    ["o arquivado é o mais antigo", "2030-01-01T00:00:00Z", "2030-02-01T00:00:00Z"],
    ["o arquivado é o mais novo", "2030-02-01T00:00:00Z", "2030-01-01T00:00:00Z"],
  ])("M1: %s, e o lead ativo continua ativo; desfazer não reabre o arquivado", async (_, a, b) => {
    const arquivado = await certame(a, { arquivado: true });
    const ativo = await certame(b, { dono: outro.id });
    await pares.decide(tenantOf(org, admin), await duvida(arquivado.id, ativo.id), true);
    const juncao = await db()
      .selectFrom("bid_merges")
      .select(["id", "into_bid_id"])
      .where("from_bid_id", "=", arquivado.id)
      .executeTakeFirstOrThrow();
    expect(juncao.into_bid_id).toBe(ativo.id);
    expect((await lead(ativo.leadId!)).archived_at).toBeNull();

    await pares.undo(tenantOf(org, admin), juncao.id);
    expect((await lead(ativo.leadId!)).archived_at).toBeNull();
    expect((await lead(arquivado.leadId!)).archived_at).not.toBeNull();
  });

  it("M2 e lembrete à mão: evento do portal e data ajustada acompanham, e voltam no desfazer", async () => {
    const fica = await certame("2030-01-01T00:00:00Z", {});
    const sai = await certame("2030-02-01T00:00:00Z");
    const evento = (
      await db()
        .insertInto("supplier_events")
        .values({
          organization_id: org.id,
          dedupe: randomUUID(),
          fingerprint: randomUUID(),
          message_hash: randomUUID(),
          proposal: JSON.stringify({ kind: "suspensao", deadline: "2030-03-01T12:00:00Z" }),
          state: "approved",
          bid_id: sai.id,
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const automatica = new Date("2030-03-01T12:00:00Z");
    const manual = new Date("2030-02-20T09:00:00Z");
    for (const [bid, due, aMao] of [
      [fica.id, automatica, false],
      [sai.id, manual, true],
    ] as const)
      await db()
        .insertInto("bid_reminders")
        .values({
          organization_id: org.id,
          bid_id: bid,
          kind: "proposta",
          due_at: due,
          manual: aMao,
        } as never)
        .execute();

    await pares.decide(tenantOf(org, admin), await duvida(fica.id, sai.id), true);
    const doEvento = () =>
      db()
        .selectFrom("supplier_events")
        .select("bid_id")
        .where("id", "=", evento)
        .executeTakeFirstOrThrow();
    expect((await doEvento()).bid_id).toBe(fica.id);
    expect(
      await withTenant(app, { organizationId: org.id }, (trx) => situacaoDoCertame(trx, fica.id)),
    ).toMatchObject({ estado: "suspenso" });
    expect(await lembrete(fica.id)).toMatchObject({
      due_at: manual,
      manual: true,
      state: "suspenso",
    });

    const juncao = await db()
      .selectFrom("bid_merges")
      .select("id")
      .where("from_bid_id", "=", sai.id)
      .executeTakeFirstOrThrow();
    await pares.undo(tenantOf(org, admin), juncao.id);
    expect((await doEvento()).bid_id).toBe(sai.id);
    expect(await lembrete(fica.id)).toMatchObject({
      due_at: automatica,
      manual: false,
      state: "ativo",
    });
    expect(await lembrete(sai.id)).toMatchObject({ due_at: manual, manual: true });
  });

  it("B3: quem não alcança o lead parecido não o declara outra licitação", async () => {
    const alheio = await certame("2030-01-01T00:00:00Z", { dono: outro.id });
    const novoLead = (
      await db()
        .insertInto("leads")
        .values({ organization_id: org.id, origin: "site", owner_user_id: vendedor.id } as never)
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const meu = await certame("2030-02-01T00:00:00Z");
    const d = await duvida(alheio.id, meu.id);
    await db()
      .updateTable("permission_profiles")
      .set({ data_scope: "own" })
      .where("organization_id", "=", org.id)
      .execute();
    const dados = await db()
      .selectFrom("bids")
      .select(["agency_name", "process", "number"])
      .where("id", "=", meu.id)
      .executeTakeFirstOrThrow();
    const vincular = (quem: SyntheticUser) =>
      withTenant(app, tenantOf(org, quem), (trx) =>
        vincularLeadAoCertame(trx, org.id, quem.id, novoLead, {
          orgao: dados.agency_name,
          processo: dados.process,
          numero: dados.number,
          ano: 2030,
          distinctFrom: [alheio.id],
        }),
      );
    await expect(vincular(vendedor)).rejects.toMatchObject({
      response: { code: "BID_SIMILAR", message: expect.stringContaining("outra carteira") },
    });
    const estado = () =>
      db().selectFrom("bid_doubts").select("state").where("id", "=", d).executeTakeFirstOrThrow();
    expect((await estado()).state).toBe("pendente");
    await vincular(admin);
    expect((await estado()).state).toBe("diferente");
  });
});

describe("ordem da origem", () => {
  const par = {} as VerifiedPair;
  async function demanda() {
    const ref = `dem-revb-${++n}`;
    const op = await createSyntheticOpportunity(org, companyId, stage, ref);
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: op,
        company_id: companyId,
        demand_ref: ref,
        sequence: 1,
        idempotency_key: `idem-${ref}`,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: ref } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    return { ref, op };
  }
  const em = (dia: number) => `2020-05-0${dia}T12:00:00Z`;
  const enviar = (ref: string, cadeia: string, status: string, total: number, dia?: number) =>
    inbound.registrarProposta(par, ref, `idem-revb-${++n}-abcdef`, {
      presales_proposal_id: `prop-${cadeia}`,
      proposal_chain_id: cadeia,
      version: 1,
      status,
      proposal_type: "commercial",
      total_value: total,
      currency: "BRL",
      items: [{ description: "x", quantity: 1, unit_price: total, line_total: total }],
      ...(dia ? { changed_at: em(dia) } : {}),
    });
  const oportunidade = (id: string) =>
    db()
      .selectFrom("opportunities")
      .select(["value", "latest_proposal_summary as resumo"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  it("duas cadeias: vale a de fato mais novo, chegue quando chegar", async () => {
    for (const invertida of [false, true]) {
      const { ref, op } = await demanda();
      const envios = [
        () => enviar(ref, "A", "sent", 1000, 1),
        () => enviar(ref, "B", "sent", 2000, 2),
      ];
      for (const e of invertida ? envios.reverse() : envios) expect((await e()).status).toBe(201);
      const o = await oportunidade(op);
      expect(Number(o.value)).toBe(2000);
      expect(o.resumo?.replace(/\s/g, " ")).toContain("2.000,00");
    }
  });

  it("mesma versão: o instante manda nos dois sentidos", async () => {
    const { ref, op } = await demanda();
    await enviar(ref, "C", "sent", 1000, 3);
    expect((await enviar(ref, "C", "draft", 900, 2)).corpo).toMatchObject({ stale: true });
    const status = async () =>
      (
        await db()
          .selectFrom("proposals")
          .select("status")
          .where("opportunity_id", "=", op)
          .executeTakeFirstOrThrow()
      ).status;
    expect(await status()).toBe("enviada");
    // Voltar de fato, com instante posterior, é aceito.
    expect((await enviar(ref, "C", "revised", 1000, 4)).corpo).not.toMatchObject({ stale: true });
    expect(await status()).not.toBe("enviada");
  });

  it("retrato antigo do projeto não rebaixa status nem riscos; sem instante, aplica", async () => {
    const { ref, op } = await demanda();
    const retrato = (status: string, riscos: string[], dia?: number) =>
      inbound.aplicarEstadoDoProjeto(par, ref, `idem-revb-${++n}-abcdef`, {
        presales_project_id: "proj-1",
        status,
        technical_risks: riscos.map((description) => ({ description, severity: "alta" })),
        ...(dia ? { changed_at: em(dia) } : {}),
      });
    const gravado = () =>
      db()
        .selectFrom("presales_demand_project_state as s")
        .innerJoin("presales_demands as d", "d.id", "s.demand_id")
        .select(["s.status", "s.technical_risks as riscos"])
        .where("d.opportunity_id", "=", op)
        .executeTakeFirstOrThrow();
    const primeiro = await retrato("waiting_customer", ["novo"], 5);
    expect(primeiro.status, JSON.stringify(primeiro.corpo)).toBe(200);
    expect((await retrato("draft", [], 4)).corpo).toMatchObject({ stale: true });
    expect(await gravado()).toMatchObject({ status: "waiting_customer" });
    expect((await gravado()).riscos as unknown[]).toHaveLength(1);
    await retrato("draft", []);
    expect(await gravado()).toMatchObject({ status: "draft" });
  });
});
