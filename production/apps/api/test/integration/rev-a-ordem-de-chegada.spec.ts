import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunityProductsModule } from "../../src/modules/opportunity-products/opportunity-products.module.js";
import { OpportunityProductsService } from "../../src/modules/opportunity-products/opportunity-products.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { ProposalsModule } from "../../src/modules/proposals/proposals.module.js";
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
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMCRM-REV-A (A1/A2): nenhuma entrega atrasada, repetida ou fora de ordem rebaixa estado nem troca
 * valor, itens ou previsão. O envelope de proposta do CMPCP só traz `version` e `status`; aqui as
 * duas versões e os estados delas chegam em TODAS as ordens e o resultado tem de ser o mesmo.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-reva-${Date.now()}-${++contador}-abcdef`;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

type Envio = { v: number; status: string; total: number; doc?: string };

function permutacoes<T>(lista: T[]): T[][] {
  if (lista.length < 2) return [lista];
  return lista.flatMap((x, i) =>
    permutacoes([...lista.slice(0, i), ...lista.slice(i + 1)]).map((r) => [x, ...r]),
  );
}

const nome = (e: Envio) => `v${e.v}:${e.status}:${e.total}`;

const corpo = (e: Envio) => ({
  presales_proposal_id: `prop-reva-v${e.v}`,
  version: e.v,
  status: e.status,
  proposal_type: "commercial",
  total_value: e.total,
  currency: "BRL",
  items: [
    {
      description: `Item ${e.total}`,
      quantity: 1,
      unit_price: e.total,
      discount_percent: 0,
      line_total: e.total,
    },
  ],
  ...(e.doc
    ? {
        document: {
          filename: "p.pdf",
          mime_type: "application/pdf",
          size_bytes: e.doc.length,
          sha256: sha(Buffer.from(e.doc)),
        },
      }
    : {}),
});

describe("CMCRM-REV-A — ordem de chegada", () => {
  let org: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let dono: SyntheticUser;
  let companyId: string;
  let inbound: PresalesInboundService;
  let produtos: OpportunityProductsService;
  let raiz: string;
  const db = () => getMigratorDb();

  async function novaDemanda(): Promise<{ ref: string; op: string; demandId: string }> {
    const ref = `dem-reva-${++contador}`;
    const op = await createSyntheticOpportunity(org, companyId, stage, `Projeto ${ref}`);
    await db()
      .updateTable("opportunities")
      .set({ owner_user_id: dono.id } as never)
      .where("id", "=", op)
      .execute();
    const d = await db()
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
      .returning("id")
      .executeTakeFirstOrThrow();
    return { ref, op, demandId: d.id };
  }

  async function foto(op: string) {
    const linhas = await db()
      .selectFrom("proposals as p")
      .innerJoin("presales_proposal_provenance as ppp", "ppp.proposal_id", "p.id")
      .select([
        "p.id as id",
        "ppp.presales_version as v",
        "ppp.presales_status as presales",
        "p.status as status",
        "p.total_value as total",
        "p.sent_at as sentAt",
        "p.version as crm",
      ])
      .where("p.opportunity_id", "=", op)
      .orderBy("ppp.presales_version")
      .execute();
    const propostas = [];
    for (const l of linhas) {
      const itens = await db()
        .selectFrom("proposal_items")
        .select("line_total")
        .where("proposal_id", "=", l.id)
        .execute();
      propostas.push({
        v: l.v,
        presales: l.presales,
        status: l.status,
        total: Number(l.total),
        itens: itens.map((i) => Number(i.line_total)),
        enviadaEm: l.sentAt !== null,
      });
    }
    const o = await db()
      .selectFrom("opportunities")
      .select(["value", "latest_proposal_summary as resumo"])
      .where("id", "=", op)
      .executeTakeFirstOrThrow();
    const bom = (await produtos.approvedBom(tenantOf(org, dono), dono.email, op)) as {
      proposal: { items: Array<{ lineTotal: string }> } | null;
    };
    return {
      propostas,
      valor: Number(o.value),
      resumo: (o.resumo ?? "").replace(/\s/g, " "),
      bom: bom.proposal?.items.map((i) => Number(i.lineTotal)) ?? [],
      ordemCrm: [...linhas].sort((a, b) => a.crm - b.crm).map((l) => l.v),
    };
  }

  async function todasAsOrdens(envios: Envio[], esperado: Record<string, unknown>) {
    const erradas: string[] = [];
    for (const ordem of permutacoes(envios)) {
      const { ref, op } = await novaDemanda();
      for (const e of ordem) {
        const r = await inbound.registrarProposta(par, ref, chave(), corpo(e));
        expect(r.status, `${nome(e)} em ${ordem.map(nome).join(" > ")}`).toBe(201);
      }
      const f = await foto(op);
      const obtido = Object.fromEntries(
        Object.keys(esperado).map((k) => [k, f[k as keyof typeof f]]),
      );
      if (JSON.stringify(obtido) !== JSON.stringify(esperado)) {
        erradas.push(`${ordem.map(nome).join(" > ")} => ${JSON.stringify(obtido)}`);
      }
    }
    expect(erradas.slice(0, 3), `${erradas.length} ordens erradas`).toEqual([]);
  }

  const linha = (v: number, presales: string, status: string, total: number, enviada: boolean) => ({
    v,
    presales,
    status,
    total,
    itens: [total],
    enviadaEm: enviada,
  });

  beforeAll(async () => {
    raiz = mkdtempSync(join(tmpdir(), "reva-"));
    process.env.FILESYSTEM_STORAGE_ROOT = raiz;
    org = await createSyntheticOrg("crm-reva");
    stage = await createSyntheticPipelineStage(org);
    dono = await createSyntheticUser(org, "dono@reva.test", "member");
    companyId = await createSyntheticCompany(org, "Empresa REVA");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
        PresalesModule,
        OpportunityProductsModule,
        ProposalsModule,
      ],
    }).compile();
    inbound = moduleRef.get(PresalesInboundService);
    produtos = moduleRef.get(OpportunityProductsService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(raiz, { recursive: true, force: true });
    delete process.env.FILESYSTEM_STORAGE_ROOT;
  });

  it("uma versão, quatro estados em 24 ordens: fica a enviada, com o valor e os itens dela", async () => {
    await todasAsOrdens(
      [
        { v: 1, status: "draft", total: 900 },
        { v: 1, status: "in_approval", total: 1000 },
        { v: 1, status: "approved", total: 1050 },
        { v: 1, status: "sent", total: 1100 },
      ],
      {
        propostas: [linha(1, "sent", "enviada", 1100, true)],
        valor: 1100,
        bom: [1100],
      },
    );
  }, 120_000);

  it("enviada, vencida e aceita em 6 ordens: aceita não volta a enviada", async () => {
    await todasAsOrdens(
      [
        { v: 1, status: "sent", total: 1100 },
        { v: 1, status: "expired", total: 1100 },
        { v: 1, status: "accepted", total: 1100 },
      ],
      { propostas: [linha(1, "accepted", "aceita", 1100, true)], valor: 1100 },
    );
  }, 60_000);

  it("duas versões enviadas em 24 ordens: valor, itens, resumo e lista seguem a v2", async () => {
    await todasAsOrdens(
      [
        { v: 1, status: "approved", total: 1000 },
        { v: 1, status: "sent", total: 1100 },
        { v: 2, status: "approved", total: 2000 },
        { v: 2, status: "sent", total: 2200 },
      ],
      {
        propostas: [
          linha(1, "sent", "enviada", 1100, true),
          linha(2, "sent", "enviada", 2200, true),
        ],
        valor: 2200,
        resumo: "Proposta v2 • Entregue pelo CMPCP • R$ 2.200,00",
        bom: [2200],
        ordemCrm: [1, 2],
      },
    );
  }, 120_000);

  it("v2 ainda em elaboração em 24 ordens: o valor é o da v1 liberada; itens e resumo são os da v2", async () => {
    await todasAsOrdens(
      [
        { v: 1, status: "approved", total: 1000 },
        { v: 1, status: "sent", total: 1100 },
        { v: 2, status: "draft", total: 2000 },
        { v: 2, status: "in_approval", total: 2100 },
      ],
      {
        propostas: [
          linha(1, "sent", "enviada", 1100, true),
          linha(2, "in_approval", "aguardando_aprovacao", 2100, false),
        ],
        valor: 1100,
        bom: [2100],
        ordemCrm: [1, 2],
      },
    );
  }, 120_000);

  it("mesmo estado: o conteúdo antigo reentregue com outra chave não volta", async () => {
    const { ref, op } = await novaDemanda();
    const a = { v: 1, status: "draft", total: 100 };
    const b = { v: 1, status: "draft", total: 200 };
    for (const e of [a, b, a]) {
      expect((await inbound.registrarProposta(par, ref, chave(), corpo(e))).status).toBe(201);
    }
    expect((await foto(op)).propostas[0]).toMatchObject({ total: 200, itens: [200] });
  });

  it("o documento de um envelope atrasado é aceito sem trocar o vigente nem travar a fila", async () => {
    const { ref, op } = await novaDemanda();
    for (const [e, doc] of [
      [{ v: 1, status: "sent", total: 1100, doc: "documento final" }, "documento final"],
      [{ v: 1, status: "draft", total: 900, doc: "documento velho" }, "documento velho"],
    ] as const) {
      expect((await inbound.registrarProposta(par, ref, chave(), corpo(e))).status).toBe(201);
      const r = await inbound.guardarDocumentoDaProposta(par, ref, "1", Buffer.from(doc));
      expect(r.status).toBeLessThan(300);
    }
    const p = await db()
      .selectFrom("presales_proposal_provenance as ppp")
      .innerJoin("proposals as p", "p.id", "ppp.proposal_id")
      .select("ppp.document_sha256 as sha")
      .where("p.opportunity_id", "=", op)
      .executeTakeFirstOrThrow();
    expect(p.sha).toBe(sha(Buffer.from("documento final")));
  });

  it("previsão: evento antigo entregue depois não troca o prazo, em qualquer ordem", async () => {
    const eventos = [1, 2, 3].map((n) => ({
      event: "sla_breached",
      occurred_at: `2027-01-0${n}T10:00:00.000Z`,
      due_at: `2027-02-0${n}T10:00:00.000Z`,
    }));
    for (const ordem of permutacoes(eventos)) {
      const { ref, demandId } = await novaDemanda();
      for (const e of ordem) {
        await inbound.registrarEvento(par, ref, chave(), e);
      }
      const d = await db()
        .selectFrom("presales_demands")
        .select("remote_due_at as due")
        .where("id", "=", demandId)
        .executeTakeFirstOrThrow();
      expect(new Date(d.due as never).toISOString(), ordem.map((e) => e.occurred_at).join()).toBe(
        "2027-02-03T10:00:00.000Z",
      );
    }
  }, 60_000);

  it("previsão: retrato do projeto com cálculo anterior não troca o valor em formação", async () => {
    const { ref, demandId } = await novaDemanda();
    const retrato = (amount: number, dia: number) => ({
      presales_project_id: "proj-reva",
      status: "analysis_in_progress",
      technical_risks: [],
      working_value: { amount, currency: "BRL", computed_at: `2027-01-0${dia}T10:00:00.000Z` },
    });
    for (const c of [retrato(500, 2), retrato(400, 1)]) {
      expect((await inbound.aplicarEstadoDoProjeto(par, ref, chave(), c)).status).toBe(200);
    }
    const s = await db()
      .selectFrom("presales_demand_project_state")
      .select("working_value as w")
      .where("demand_id", "=", demandId)
      .executeTakeFirstOrThrow();
    expect((s.w as unknown as { amount: number }).amount).toBe(500);
  });
});
