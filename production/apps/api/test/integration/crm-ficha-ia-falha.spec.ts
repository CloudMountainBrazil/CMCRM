import { ConfigService } from "@nestjs/config";
import { gerarTextoViaGateway } from "ai-gateway";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveCmsaasApiKey } from "db";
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

vi.mock("ai-gateway", async (original) => ({
  ...(await original<typeof import("ai-gateway")>()),
  gerarTextoViaGateway: vi.fn(),
}));
vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  resolveCmsaasApiKey: vi.fn(),
}));

/**
 * 25/12/2026 — se a IA falha ao montar a ficha, a janela "Enviar para o CMPCP" ainda precisa da
 * lista de documentos (ela vem nesta mesma resposta) para a pessoa preencher à mão e enviar.
 */
describe("rascunho da ficha com a IA fora: os documentos continuam na resposta", () => {
  let org: SyntheticOrg;
  let opportunityId: string;
  let documentId: string;
  let service: PresalesService;

  beforeAll(async () => {
    org = await createSyntheticOrg("ficha-ia-falha");
    const owner = await createSyntheticUser(org, "dono@teste.cmcrm", "org_admin");
    const company = await createSyntheticCompany(org, "Empresa da ficha");
    const stage = await createSyntheticPipelineStage(org);
    opportunityId = await createSyntheticOpportunity(org, company, stage, "Negócio da ficha");
    const db = getMigratorDb();
    const doc = await db
      .insertInto("documents")
      .values({
        organization_id: org.id,
        company_id: company,
        opportunity_id: opportunityId,
        file_name: "edital.pdf",
        status: "processado",
        scan_verdict: "clean",
        storage_key: `teste/${org.id}/edital.pdf`,
        declared_mime_type: "application/pdf",
        size_bytes: 10,
        checksum_sha256: "a".repeat(64),
        uploaded_by_user_id: owner.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    documentId = doc.id;
    await db
      .insertInto("document_chunks")
      .values({
        organization_id: org.id,
        document_id: documentId,
        chunk_index: 0,
        page: 1,
        start_offset: 0,
        end_offset: 18,
        text: "Edital de câmeras.",
        embedding_model: "teste",
        embedding: `[${Array.from({ length: 1536 }, () => "0.1").join(",")}]`,
      })
      .execute();
    const config = new ConfigService({ CMSAAS_BASE_URL: "http://127.0.0.1:9" });
    service = new PresalesService(
      getAppDb(),
      undefined as never,
      undefined as never,
      config,
      undefined as never,
    );
  });

  afterAll(async () => {
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function conferir(motivo: RegExp) {
    const r = await service.rascunharFicha(tenantOf(org), opportunityId, {
      viewerEmail: "dono@teste.cmcrm",
      documentIds: [documentId],
    });
    expect(r.documentos.map((d) => [d.id, d.enviavel])).toEqual([[documentId, true]]);
    expect(r.sheet).toEqual({ title: "Negócio da ficha" });
    expect(r.aviso).toMatch(motivo);
    expect(r.custoUsd).toBeNull();
  }

  it("sem chave da IA configurada", async () => {
    vi.mocked(resolveCmsaasApiKey).mockResolvedValue({ apiKey: null } as never);
    await conferir(/preencha a ficha manualmente/);
  });

  it("a IA responde com falha", async () => {
    vi.mocked(resolveCmsaasApiKey).mockResolvedValue({ apiKey: "chave-de-teste" } as never);
    vi.mocked(gerarTextoViaGateway).mockResolvedValue({
      ok: false,
      motivo: "tempo esgotado",
    } as never);
    await conferir(/tempo esgotado.*preencha a ficha manualmente/);
  });
});
