import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clamdFalso } from "../helpers/clamd-falso.js";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunityProductsModule } from "../../src/modules/opportunity-products/opportunity-products.module.js";
import { OpportunityProductsService } from "../../src/modules/opportunity-products/opportunity-products.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { ProposalsModule } from "../../src/modules/proposals/proposals.module.js";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";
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
 * CRM-FINAL3 (08/12/2026) — o Pre-Sales manda o envelope da MESMA versão a cada mudança de estado
 * (rascunho 0/BRL → em aprovação 1800/USD com documento novo → aprovada 1800/USD). O CRM aceita a
 * atualização de valor, moeda, itens e documento enquanto a proposta não foi enviada ao cliente;
 * depois de enviada, conteúdo diferente segue 409; o mesmo envelope repetido é idempotente.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-final3-${Date.now()}-${++contador}-abcdef`;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const DOC_A = Buffer.from("documento do rascunho v2");
const DOC_B = Buffer.from("documento da v2 em aprovacao, com preco novo");

describe("CRM-FINAL3 — reentrega da mesma versão atualiza valor, moeda, itens e documento", () => {
  let org: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let dono: SyntheticUser;
  let companyId: string;
  let inbound: PresalesInboundService;
  let produtos: OpportunityProductsService;
  let propostas: ProposalsService;
  let raiz: string;
  const db = () => getMigratorDb();

  async function oportunidadeComDemanda(ref: string): Promise<string> {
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
    return op;
  }

  const envelope = (o: {
    status: string;
    total: number;
    currency?: string;
    doc: Buffer;
    item?: string;
  }) => ({
    presales_proposal_id: "prop_50efc4ffcdd5527a",
    version: 2,
    status: o.status,
    proposal_type: "commercial",
    total_value: o.total,
    ...(o.currency ? { currency: o.currency } : {}),
    items: [
      {
        code: "SW-1",
        description: o.item ?? "Switch core",
        quantity: 1,
        unit_price: o.total,
        discount_percent: 0,
        line_total: o.total,
      },
    ],
    document: {
      filename: "proposta-v2.pdf",
      mime_type: "application/pdf",
      size_bytes: o.doc.length,
      sha256: sha(o.doc),
    },
  });

  const enviar = (ref: string, corpo: unknown) =>
    inbound.registrarProposta(par, ref, chave(), corpo);

  const lido = async (op: string) => {
    const p = await db()
      .selectFrom("proposals")
      .select(["id", "status", "total_value", "currency"])
      .where("opportunity_id", "=", op)
      .executeTakeFirstOrThrow();
    const o = await db()
      .selectFrom("opportunities")
      .select(["value", "currency", "latest_proposal_summary as resumo"])
      .where("id", "=", op)
      .executeTakeFirstOrThrow();
    const trilha = await db()
      .selectFrom("opportunity_value_trail")
      .select(["new_value as novo", "currency as moeda"])
      .where("opportunity_id", "=", op)
      .orderBy("occurred_at")
      .execute();
    const itens = await db()
      .selectFrom("proposal_items")
      .select(["description", "line_total"])
      .where("proposal_id", "=", p.id)
      .execute();
    const historico = await db()
      .selectFrom("presales_proposal_document_history")
      .select(["document_sha256 as sha", "replaced_by_sha256 as por"])
      .execute();
    return { p, o, trilha, itens, historico };
  };

  beforeAll(async () => {
    raiz = mkdtempSync(join(tmpdir(), "final3-"));
    process.env.FILESYSTEM_STORAGE_ROOT = raiz;
    org = await createSyntheticOrg("crm-final3");
    stage = await createSyntheticPipelineStage(org);
    dono = await createSyntheticUser(org, "dono@final3.test", "member");
    companyId = await createSyntheticCompany(org, "Empresa FINAL3");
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
    propostas = moduleRef.get(ProposalsService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(raiz, { recursive: true, force: true });
    delete process.env.FILESYSTEM_STORAGE_ROOT;
  });

  it("(a)(b)(c) rascunho 0/BRL → em aprovação 1800/USD + documento novo → aprovada; depois de enviada 409; repetida idempotente", async () => {
    const ref = "dem-final3";
    const op = await oportunidadeComDemanda(ref);

    // v2 rascunho, total 0 / BRL, documento A.
    const r1 = await enviar(
      ref,
      envelope({ status: "draft", total: 0, currency: "BRL", doc: DOC_A }),
    );
    expect(r1.status).toBe(201);
    expect((await inbound.guardarDocumentoDaProposta(par, ref, "2", DOC_A)).status).toBe(201);
    expect(Number((await lido(op)).p.total_value)).toBe(0);

    // v2 em aprovação, 1800 / USD, documento B (o que o CMPCP mandou: 409 / 422 antes).
    const r2 = await enviar(
      ref,
      envelope({ status: "in_approval", total: 1800, currency: "USD", doc: DOC_B }),
    );
    expect(r2.status).toBe(201);
    const campos = (r2.corpo as { fields_updated?: string[] }).fields_updated ?? [];
    expect(campos).toEqual(
      expect.arrayContaining(["total_value", "currency", "items", "document"]),
    );
    expect((await inbound.guardarDocumentoDaProposta(par, ref, "2", DOC_A)).status).toBe(422);
    expect((await inbound.guardarDocumentoDaProposta(par, ref, "2", DOC_B)).status).toBe(201);

    // v2 aprovada, 1800 / USD: aprovação interna atualiza a proposta, não o valor (R2-07).
    const r3 = await enviar(
      ref,
      envelope({ status: "approved", total: 1800, currency: "USD", doc: DOC_B }),
    );
    expect(r3.status).toBe(201);
    expect((r3.corpo as { value_trail_entry_id?: string }).value_trail_entry_id).toBeUndefined();
    const valorAntes = Number((await lido(op)).o.value);

    const e = await lido(op);
    expect(Number(e.p.total_value)).toBe(1800);
    expect(e.p.currency).toBe("USD");
    expect(e.itens.map((i) => Number(i.line_total))).toEqual([1800]);
    expect(e.o.resumo).toMatch(/US\$\s?1\.800,00/);
    expect(Number(e.o.value)).toBe(valorAntes);
    expect(valorAntes).not.toBe(1800);
    expect(e.trilha).toHaveLength(0);
    expect(e.historico).toEqual([{ sha: sha(DOC_A), por: sha(DOC_B) }]);

    const bom = (await produtos.approvedBom(tenantOf(org, dono), dono.email, op)) as {
      proposal: { currency: string; totalValue: string; items: Array<{ lineTotal: string }> };
    };
    expect(bom.proposal.currency).toBe("USD");
    expect(Number(bom.proposal.items[0]!.lineTotal)).toBe(1800);
    const antivirus = await clamdFalso();
    const doc = await propostas.downloadDocument(tenantOf(org, dono), dono.email, e.p.id);
    expect(doc.data.equals(DOC_B)).toBe(true);
    antivirus.close();

    // (c) o mesmo envelope repetido (chave nova): idempotente, sem trilha nem histórico novos.
    const r4 = await enviar(
      ref,
      envelope({ status: "approved", total: 1800, currency: "USD", doc: DOC_B }),
    );
    expect(r4.status).toBe(201);
    expect((r4.corpo as { fields_updated?: string[] }).fields_updated).toBeUndefined();
    expect((r4.corpo as { value_trail_entry_id?: string }).value_trail_entry_id).toBeUndefined();
    const depoisDeC = await lido(op);
    expect(depoisDeC.trilha).toHaveLength(0);
    expect(depoisDeC.historico).toHaveLength(1);

    // moeda ausente na reentrega: mantém a gravada (USD), não vira BRL.
    const r5 = await enviar(ref, envelope({ status: "approved", total: 1800, doc: DOC_B }));
    expect(r5.status).toBe(201);
    expect((await lido(op)).p.currency).toBe("USD");

    // (b) depois de enviada ao cliente: conteúdo diferente = 409 descritivo, nada muda.
    expect(
      (await enviar(ref, envelope({ status: "sent", total: 1800, currency: "USD", doc: DOC_B })))
        .status,
    ).toBe(201);
    const liberada = await lido(op);
    expect(liberada.p.status).toBe("enviada");
    // Liberada: agora o valor da oportunidade muda, uma vez.
    expect(Number(liberada.o.value)).toBe(1800);
    expect(liberada.o.currency).toBe("USD");
    expect(liberada.trilha.map((t) => Number(t.novo))).toEqual([1800]);
    const valor = await enviar(
      ref,
      envelope({ status: "sent", total: 2500, currency: "USD", doc: DOC_B }),
    );
    expect(valor.status).toBe(409);
    expect((valor.corpo as { error: string }).error).toBe("proposal_version_conflict");
    const outroDoc = await enviar(
      ref,
      envelope({ status: "sent", total: 1800, currency: "USD", doc: DOC_A }),
    );
    expect(outroDoc.status).toBe(409);
    const fim = await lido(op);
    expect(Number(fim.p.total_value)).toBe(1800);
    expect(fim.historico).toHaveLength(1);
  });
});
