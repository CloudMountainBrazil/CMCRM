import { randomUUID } from "node:crypto";
import { comTeto } from "../../../../packages/ai-gateway/test/cmsaas-substituto.js";
import { ConfigService } from "@nestjs/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveCmsaasApiKey } from "db";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  resolveCmsaasApiKey: vi.fn(),
}));

/**
 * R2-13 e R2-08 (parecer de 30/12/2026), pelas rotas do produto e contra o banco de teste.
 * O CMSaaS é SUBSTITUÍDO (só o `fetch`): a prova com o CMSaaS real está PENDENTE.
 */
const config = new ConfigService({ CMSAAS_BASE_URL: "https://cmsaas.substituto" });
const orgs: SyntheticOrg[] = [];

function cmsaas(custo = 0.01, resposta?: () => Promise<Response>) {
  const chamadas = vi.fn(async () => {
    if (resposta) return resposta();
    await new Promise((r) => setTimeout(r, 150));
    return new Response(
      JSON.stringify({ success: true, text: '{"title":"Ficha"}', billed_cost_usd: custo }),
      { status: 200 },
    );
  });
  vi.stubGlobal("fetch", comTeto(chamadas));
  return chamadas;
}

async function cenario(limite: number, quantos = 6) {
  const org = await createSyntheticOrg("ia-reserva");
  orgs.push(org);
  const dono = await createSyntheticUser(org, `dono-${org.id}@teste.cmcrm`, "org_admin");
  const db = getMigratorDb();
  await db
    .updateTable("organizations")
    .set({ ai_monthly_budget_usd: String(limite) })
    .where("id", "=", org.id)
    .execute();
  const stage = await createSyntheticPipelineStage(org);
  const fichas: string[] = [];
  for (let i = 0; i < quantos; i += 1) {
    const company = await createSyntheticCompany(org, `Empresa ${i}`);
    const opp = await createSyntheticOpportunity(org, company, stage, `Negócio ${i}`);
    const doc = await db
      .insertInto("documents")
      .values({
        organization_id: org.id,
        company_id: company,
        opportunity_id: opp,
        file_name: "edital.pdf",
        status: "processado",
        scan_verdict: "clean",
        storage_key: `teste/${org.id}/${i}.pdf`,
        declared_mime_type: "application/pdf",
        size_bytes: 10,
        checksum_sha256: "a".repeat(64),
        uploaded_by_user_id: dono.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("document_chunks")
      .values({
        organization_id: org.id,
        document_id: doc.id,
        chunk_index: 0,
        page: 1,
        start_offset: 0,
        end_offset: 18,
        text: `Edital ${i}.`,
        embedding_model: "teste",
        embedding: `[${Array.from({ length: 1536 }, () => "0.1").join(",")}]`,
      })
      .execute();
    fichas.push(opp);
  }
  const ficha = new PresalesService(
    getAppDb(),
    undefined as never,
    undefined as never,
    config,
    undefined as never,
  );
  // R4-3-008: a IA só lê o que o vendedor marcou; aqui ele marca o edital da oportunidade.
  const rascunhar = async (opp: string) => {
    const docs = await db
      .selectFrom("documents")
      .select("id")
      .where("opportunity_id", "=", opp)
      .execute();
    return ficha.rascunharFicha(tenantOf(org), opp, {
      viewerEmail: dono.email,
      documentIds: docs.map((d) => d.id),
    });
  };
  return { org, dono, fichas, ficha, rascunhar };
}

async function saldo(organizationId: string) {
  const db = getMigratorDb();
  const uso = await db
    .selectFrom("organizations")
    .select("ai_current_month_usage_usd as u")
    .where("id", "=", organizationId)
    .executeTakeFirstOrThrow();
  const reservas = await db
    .selectFrom("ai_budget_reservations")
    .select(["status", "reserved_usd"])
    .where("organization_id", "=", organizationId)
    .execute()
    .catch(() => []);
  return { uso: Number(uso.u), reservas };
}

describe("IA: reserva antes de sair (R2-13, R2-08)", () => {
  beforeAll(() => {
    vi.mocked(resolveCmsaasApiKey).mockResolvedValue({ apiKey: "chave-de-teste" } as never);
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    for (const o of orgs) await deleteSyntheticOrg(o.id);
    await closeTestDbConnections();
  });

  it("saldo para uma ficha e seis pedidos simultâneos: só um sai", async () => {
    const { org, fichas, rascunhar } = await cenario(0.5);
    const fetchMock = cmsaas(0.5);
    const rs = await Promise.all(fichas.map((o) => rascunhar(o)));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Quem ficou de fora continua podendo preencher à mão.
    expect(rs.filter((r) => /preencha a ficha manualmente/.test(r.aviso ?? ""))).toHaveLength(5);
    expect((await saldo(org.id)).uso).toBeCloseTo(0.5, 6);
  });

  it("saldo para três: saem três, e as organizações não dividem saldo", async () => {
    const a = await cenario(1.5);
    const b = await cenario(0.5, 2);
    const fetchMock = cmsaas(0.01);
    await Promise.all([
      ...a.fichas.map((o) => a.rascunhar(o)),
      ...b.fichas.map((o) => b.rascunhar(o)),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("reabrir a ficha já lida não cobra de novo", async () => {
    const { fichas, rascunhar } = await cenario(5, 1);
    const fetchMock = cmsaas(0.01);
    await rascunhar(fichas[0]!);
    const segunda = await rascunhar(fichas[0]!);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(segunda.sheet.title).toBe("Ficha");
    expect(segunda.custoUsd).toBeNull();
  });

  it("IA desligada: ficha e explicação do lead não saem", async () => {
    const { org, dono, fichas, rascunhar } = await cenario(5, 1);
    await getMigratorDb()
      .updateTable("organizations")
      .set({ ai_enabled: false })
      .where("id", "=", org.id)
      .execute();
    const lead = await getMigratorDb()
      .insertInto("leads")
      .values({
        organization_id: org.id,
        contact_name: "Contato de teste",
        owner_user_id: dono.id,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    const fetchMock = cmsaas();
    const r = await rascunhar(fichas[0]!);
    expect(r.aviso).toMatch(/desativada.*preencha a ficha manualmente/);
    const leads = new LeadsService(getAppDb(), {} as never, config);
    await expect(leads.getScoreExplanation(tenantOf(org), dono.email, lead.id)).rejects.toThrow(
      /desativada/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resposta perdida depois do envio: o saldo segue preso e a operação não se repete", async () => {
    const { org, fichas, rascunhar } = await cenario(0.5, 2);
    const fetchMock = cmsaas(0, async () => {
      throw new TypeError("fetch failed");
    });
    await rascunhar(fichas[0]!);
    const repetida = await rascunhar(fichas[0]!);
    const outra = await rascunhar(fichas[1]!);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(repetida.aviso).toMatch(/sem confirmação/);
    expect(outra.aviso).toMatch(/saldo/);
    expect((await saldo(org.id)).reservas.map((r) => r.status)).toEqual(["incerta"]);
  });

  it("o CMSaaS nega: a reserva é cancelada e o saldo volta", async () => {
    const { org, fichas, rascunhar } = await cenario(0.5, 1);
    const fetchMock = cmsaas(
      0,
      async () =>
        new Response(JSON.stringify({ success: false, code: "quota_exceeded" }), { status: 403 }),
    );
    await rascunhar(fichas[0]!);
    await rascunhar(fichas[0]!);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const s = await saldo(org.id);
    expect(s.uso).toBe(0);
    expect(s.reservas.map((r) => r.status)).toEqual(["cancelada", "cancelada"]);
  });

  it("imagem de CNPJ sem organização: nada sai e o PDF/manual seguem", async () => {
    const fetchMock = cmsaas();
    const cnpj = new CnpjEnrichmentService(getAppDb(), {} as never, config);
    await expect(cnpj.extractFromDocument("image/png", Buffer.from(randomUUID()))).rejects.toThrow(
      /digite o CNPJ manualmente/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
