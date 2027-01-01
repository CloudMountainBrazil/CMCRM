import { mkdtempSync, rmSync } from "node:fs";
import { comTeto } from "../../../../packages/ai-gateway/test/cmsaas-substituto.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { registrarVerificacao, resolveCmsaasApiKey, withTenant } from "db";
import { AiAnalysisService } from "../../src/modules/ai-analysis/ai-analysis.service.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import { MODOS_DE_ORIENTACAO } from "../../src/modules/presales/presales-sheet.js";
import {
  assignProfileBySlug,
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
  type SyntheticUser,
} from "../helpers/test-db.js";

vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  resolveCmsaasApiKey: vi.fn(),
}));

/** Correção 30/12, etapa 2D. CMSaaS, CMPCP e Temporal são SUBSTITUÍDOS: nada sai do processo. */
describe("etapa 2D: anexo no lead, ficha só com o marcado, apelido e limpeza de campo", () => {
  let org: SyntheticOrg;
  let vendedor: SyntheticUser;
  let outro: SyntheticUser;
  let empresa: string;
  let stage: string;
  let storageRoot: string;
  let leads: LeadsService;
  let documentos: DocumentsService;
  let envio: PresalesService;
  const patches: Array<{
    demandId: string;
    corpo: { opportunity: Record<string, unknown>; opportunity_clear?: string[] };
  }> = [];
  const db = () => getMigratorDb();
  const ctx = (u: SyntheticUser) => tenantOf(org, u);

  beforeAll(async () => {
    vi.mocked(resolveCmsaasApiKey).mockResolvedValue({ apiKey: "chave-de-teste" } as never);
    org = await createSyntheticOrg("etapa2d");
    vendedor = await createSyntheticUser(org, "vendedor@e2d.test", "member");
    outro = await createSyntheticUser(org, "outro@e2d.test", "member");
    for (const u of [vendedor, outro]) await assignProfileBySlug(org, u.id, "executivo-comercial");
    await db()
      .updateTable("organizations")
      .set({ ai_monthly_budget_usd: "10" })
      .where("id", "=", org.id)
      .execute();
    stage = await createSyntheticPipelineStage(org);
    empresa = await createSyntheticCompany(org, "Delta Siderurgia Ltda");
    await db()
      .updateTable("companies")
      .set({ owner_user_id: vendedor.id })
      .where("id", "=", empresa)
      .execute();
    storageRoot = mkdtempSync(join(tmpdir(), "cmcrm-2d-"));
    process.env.FILESYSTEM_STORAGE_ROOT = storageRoot;
    const config = new ConfigService({ CMSAAS_BASE_URL: "https://cmsaas.substituto" });
    leads = new LeadsService(
      getAppDb(),
      {
        createInTransaction: async (
          _trx: unknown,
          _t: unknown,
          _e: unknown,
          dto: { ownerUserId: string; companyId: string },
        ) => {
          const id = await createSyntheticOpportunity(org, dto.companyId, stage, "Nascida do lead");
          await db()
            .updateTable("opportunities")
            .set({ owner_user_id: dto.ownerUserId })
            .where("id", "=", id)
            .execute();
          return { id };
        },
      } as never,
      config,
    );
    documentos = new DocumentsService(
      getAppDb(),
      {} as never,
      {} as never,
      { startProcessing: async () => undefined } as never,
      leads,
    );
    envio = new PresalesService(
      getAppDb(),
      {
        entregarDemanda: async () => undefined,
      } as never,
      { emit: () => true } as never,
      config,
      {} as never,
    );
    Object.assign(envio, {
      status: async () => ({ integrado: true, motivo: null }),
      resolverPairId: async () => "par-de-teste",
    });
  });

  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(storageRoot, { recursive: true, force: true });
  });

  const criarLead = async (dono: SyntheticUser) =>
    (
      await db()
        .insertInto("leads")
        .values({ organization_id: org.id, contact_name: "Contato", owner_user_id: dono.id })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;

  /** Sobe pelo serviço (grava em disco) e faz o papel do processamento (antivírus e texto). */
  async function anexar(leadId: string, n: number) {
    const doc = await documentos.upload(ctx(vendedor), vendedor.email, {
      fileName: `anexo-${n}.txt`,
      declaredMimeType: "text/plain",
      data: Buffer.from(`conteudo ${n}`),
      leadId,
    });
    await db()
      .updateTable("documents")
      .set({ status: "processado", scan_verdict: "clean" })
      .where("id", "=", doc.id)
      .execute();
    await db()
      .insertInto("document_chunks")
      .values({
        organization_id: org.id,
        document_id: doc.id,
        chunk_index: 0,
        page: 1,
        start_offset: 0,
        end_offset: 10,
        text: `segredo-do-anexo-${n}`,
        embedding_model: "nenhum",
        embedding: `[${new Array(1536).fill(0).join(",")}]`,
      })
      .execute();
    const sha = (
      await db()
        .selectFrom("documents")
        .select("checksum_sha256 as s")
        .where("id", "=", doc.id)
        .executeTakeFirstOrThrow()
    ).s!;
    return { id: doc.id, sha };
  }

  let oportunidade: string;
  const anexos: Array<{ id: string; sha: string }> = [];
  const ficha = {
    title: "Projeto",
    vertical: "",
    description: "Escopo",
    deadline: "2030-01-01",
    proposal_validity_date: "2030-02-01",
    ai_orientation_mode: MODOS_DE_ORIENTACAO[0],
  };

  it("lead: três anexos, converte sem novo envio, vão dois; o terceiro não atravessa", async () => {
    const lead = await criarLead(vendedor);
    for (const n of [1, 2, 3]) anexos.push(await anexar(lead, n));
    expect(await documentos.list(ctx(vendedor), vendedor.email, { leadId: lead })).toHaveLength(3);
    // permissão: quem não enxerga o lead não anexa nem lista
    await expect(
      documentos.upload(ctx(outro), outro.email, {
        fileName: "x.txt",
        declaredMimeType: "text/plain",
        data: Buffer.from("x"),
        leadId: lead,
      }),
    ).rejects.toThrow("lead inválido");
    expect(await documentos.list(ctx(outro), outro.email, { leadId: lead })).toEqual([]);

    const convertido = await leads.convert(ctx(vendedor), vendedor.email, lead, {
      companyId: empresa,
      opportunityName: "Nascida do lead",
    } as never);
    oportunidade = convertido.convertedOpportunityId!;
    const naOportunidade = await documentos.list(ctx(vendedor), vendedor.email, {
      opportunityId: oportunidade,
    });
    expect(naOportunidade.map((d) => d.id).sort()).toEqual(anexos.map((a) => a.id).sort());
    expect(naOportunidade.every((d) => d.companyId === empresa)).toBe(true);
    await expect(anexar(lead, 4)).rejects.toThrow("já convertido");

    const trilha = await db()
      .selectFrom("audit_log")
      .select("action")
      .where("entity_table", "=", "documents")
      .where("entity_id", "=", anexos[0]!.id)
      .execute();
    expect(trilha.map((t) => t.action)).toContain("insert");

    const vertical = await db()
      .insertInto("verticals")
      .values({ organization_id: org.id, name: "Indústria", name_key: "industria" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db()
      .updateTable("opportunities")
      .set({ vertical_id: vertical.id })
      .where("id", "=", oportunidade)
      .execute();
    const r = await envio.criarDemanda(ctx(vendedor), vendedor.email, oportunidade, {
      sheet: ficha as never,
      clientRequestId: randomUUID(),
      baseSequence: 0,
      documentIds: [anexos[0]!.id, anexos[1]!.id],
      documentHashes: { [anexos[0]!.id]: anexos[0]!.sha, [anexos[1]!.id]: anexos[1]!.sha },
    });
    const { envelope } = await db()
      .selectFrom("presales_demands")
      .select("envelope")
      .where("id", "=", r.id)
      .executeTakeFirstOrThrow();
    expect((envelope as { documents: unknown[] }).documents).toHaveLength(2);
    expect(JSON.stringify(envelope)).not.toContain("anexo-3");
    expect(JSON.stringify(envelope)).not.toContain("segredo-do-anexo-3");
  });

  it("lead transferido: o anexo muda de mãos, antes e depois da conversão", async () => {
    const lead = await criarLead(vendedor);
    const doc = await anexar(lead, 5);
    const ve = async (u: SyntheticUser) =>
      (await documentos.list(ctx(u), u.email, {})).some((d) => d.id === doc.id);
    expect(await ve(vendedor)).toBe(true);
    await db()
      .updateTable("leads")
      .set({ owner_user_id: outro.id })
      .where("id", "=", lead)
      .execute();
    expect([await ve(vendedor), await ve(outro)]).toEqual([false, true]);
    // conta que não é do antigo: dono de conta continua vendo o que é dela.
    await leads.convert(ctx(outro), outro.email, lead, {
      companyId: await createSyntheticCompany(org, "Épsilon Logística"),
      opportunityName: "Do lead transferido",
    } as never);
    expect([await ve(vendedor), await ve(outro)]).toEqual([false, true]);
  });

  it("ficha por IA lê só os arquivos marcados, e nenhum quando nada foi marcado", async () => {
    await db()
      .insertInto("opportunity_enrichment_suggestions")
      .values({
        organization_id: org.id,
        opportunity_id: oportunidade,
        document_id: anexos[2]!.id,
        field: "description",
        value: "segredo-sugerido-do-anexo-3",
        model: "teste",
      })
      .execute();
    const enviados: string[] = [];
    const chamadas = vi.fn(async (_u: unknown, init?: { body?: unknown }) => {
      enviados.push(String(init?.body));
      return new Response(
        JSON.stringify({ success: true, text: '{"title":"Ficha"}', billed_cost_usd: 0.01 }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", comTeto(chamadas));

    const semNada = await envio.rascunharFicha(ctx(vendedor), oportunidade);
    expect(chamadas).not.toHaveBeenCalled();
    expect(JSON.stringify(semNada.sheet)).not.toContain("segredo");

    const dois = await envio.rascunharFicha(ctx(vendedor), oportunidade, {
      viewerEmail: vendedor.email,
      documentIds: [anexos[0]!.id, anexos[1]!.id],
    });
    expect(chamadas).toHaveBeenCalledTimes(1);
    expect(enviados[0]).toContain("segredo-do-anexo-1");
    expect(enviados[0]).not.toContain("anexo-3");
    expect(JSON.stringify(dois.sheet)).not.toContain("segredo-sugerido");

    await expect(
      envio.rascunharFicha(ctx(outro), oportunidade, {
        viewerEmail: outro.email,
        documentIds: [anexos[0]!.id],
      }),
    ).rejects.toThrow("não está disponível");
    expect(chamadas).toHaveBeenCalledTimes(1);
  });

  it("apelido (nome fantasia) da conta perdida também esconde o texto de IA", async () => {
    const conta = await createSyntheticCompany(org, "Omega Participações S A");
    await db()
      .updateTable("companies")
      .set({ owner_user_id: vendedor.id, trade_name: "Gigante do Aço" })
      .where("id", "=", conta)
      .execute();
    await db()
      .insertInto("ai_saved_analyses")
      .values({
        organization_id: org.id,
        created_by_user_id: vendedor.id,
        name: "apelido",
        prompt: "como vai?",
        summary: "A Delta Siderurgia vai bem; o Gigante do Aço parou",
        blocks: "[]",
      })
      .execute();
    const analises = new AiAnalysisService(getAppDb(), {} as never, {} as never);
    const nomes = async () =>
      (await analises.list(ctx(vendedor), vendedor.email)).map((a) => a.name);
    expect(await nomes()).toContain("apelido");
    await db()
      .updateTable("companies")
      .set({ owner_user_id: outro.id })
      .where("id", "=", conta)
      .execute();
    expect(await nomes()).not.toContain("apelido");
  });

  /** O aviso entra na fila na transação do ato: o teste lê o que ficou gravado. */
  async function avisarMudanca(oportunidadeId: string, nota: string) {
    const fila = () =>
      getMigratorDb()
        .selectFrom("presales_update_sends")
        .select(["id", "demand_id as demandId", "body as corpo"])
        .where("organization_id", "=", org.id)
        .where("kind", "=", "atualizacao")
        .where("done_at", "is", null);
    await withTenant(getAppDb(), ctx(vendedor), (trx) =>
      envio.avisarMudancaDaOportunidade(trx, org.id, vendedor.email, oportunidadeId, nota),
    );
    const novos = await fila().execute();
    patches.push(...(novos as never[]));
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ done_at: new Date().toISOString() })
      .where("organization_id", "=", org.id)
      .where("done_at", "is", null)
      .execute();
  }

  it("R2-03: opportunity_clear só com o aviso do CMPCP, e só do que tinha valor", async () => {
    await db()
      .updateTable("opportunities")
      .set({ value: 100, expected_close_date: "2030-03-01", probability: null, origin: null })
      .where("id", "=", oportunidade)
      .execute();
    const r = await envio.criarDemanda(ctx(vendedor), vendedor.email, oportunidade, {
      sheet: ficha as never,
      documentIds: [],
      clientRequestId: randomUUID(),
      baseSequence: (
        await db()
          .selectFrom("presales_demands")
          .select("id")
          .where("opportunity_id", "=", oportunidade)
          .execute()
      ).length,
    });
    await db()
      .updateTable("presales_demands")
      .set({ delivery_status: "entregue" })
      .where("opportunity_id", "=", oportunidade)
      .execute();
    // probabilidade preenchida DEPOIS do envio e apagada em seguida: também é limpeza.
    for (const probability of [40, null]) {
      await db()
        .updateTable("opportunities")
        .set({ probability })
        .where("id", "=", oportunidade)
        .execute();
    }
    await db()
      .updateTable("opportunities")
      .set({ expected_close_date: null })
      .where("id", "=", oportunidade)
      .execute();
    const avisar = async (suporta: boolean) => {
      patches.length = 0;
      await registrarVerificacao(getAppDb(), {
        ok: true,
        installationId: randomUUID(),
        customerId: "c",
        environment: "test",
        queueEnabled: true,
        demandClearSupported: suporta,
      });
      await avisarMudanca(oportunidade, "x");
      return patches.find((p) => p.demandId === r.id)!.corpo;
    };
    expect(await avisar(false)).not.toHaveProperty("opportunity_clear");
    const corpo = await avisar(true);
    expect([...corpo.opportunity_clear!].sort()).toEqual(["expected_close_date", "probability"]);
    expect(corpo.opportunity.value).toBe(100);
    await registrarVerificacao(getAppDb(), {
      ok: true,
      installationId: randomUUID(),
      customerId: "c",
      environment: "test",
      queueEnabled: true,
      demandClearSupported: false,
    });
  });
});
