import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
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

/** 25/12/2026: com a IA fora o documento fica em "falha"; guardado e verificado, ele conta. */
describe("documento não lido: conta no envio só se o antivírus aprovou", () => {
  let org: SyntheticOrg;
  let opportunityId: string;
  let service: PresalesService;

  beforeAll(async () => {
    org = await createSyntheticOrg("doc-nao-lido");
    const owner = await createSyntheticUser(org, "dono@teste.cmcrm", "org_admin");
    const company = await createSyntheticCompany(org, "Empresa do anexo");
    const stage = await createSyntheticPipelineStage(org);
    opportunityId = await createSyntheticOpportunity(org, company, stage, "Negócio do anexo");
    for (const [nome, status, veredito] of [
      ["limpo.pdf", "falha", "clean"],
      ["sem-scan.pdf", "falha", "error"],
      ["virus.pdf", "infectado", "infected"],
      ["na-fila.pdf", "processando", null],
    ] as const) {
      await getMigratorDb()
        .insertInto("documents")
        .values({
          organization_id: org.id,
          company_id: company,
          opportunity_id: opportunityId,
          file_name: nome,
          storage_key: `teste/${org.id}/${nome}`,
          declared_mime_type: "application/pdf",
          size_bytes: 10,
          checksum_sha256: "a".repeat(64),
          status,
          scan_verdict: veredito,
          uploaded_by_user_id: owner.id,
        })
        .execute();
    }
    service = new PresalesService(
      getAppDb(),
      undefined as never,
      undefined as never,
      new ConfigService({ CMSAAS_BASE_URL: "http://127.0.0.1:9" }),
      undefined as never,
    );
  });

  afterAll(async () => {
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("só o arquivo verificado é enviável, com o aviso de que não foi lido", async () => {
    const r = await service.rascunharFicha(tenantOf(org), opportunityId);
    const porNome = Object.fromEntries(r.documentos.map((d) => [d.fileName, d]));
    expect(porNome["limpo.pdf"]).toMatchObject({ enviavel: true, motivo: null });
    expect(porNome["limpo.pdf"]!.aviso).toMatch(/leitura do arquivo falhou/);
    for (const nome of ["sem-scan.pdf", "virus.pdf", "na-fila.pdf"])
      expect(porNome[nome]!.enviavel).toBe(false);
  });

  it("tentar ler de novo reinicia o processamento, e só do que falhou", async () => {
    const iniciados: string[] = [];
    const documents = new DocumentsService(
      getAppDb(),
      undefined as never,
      undefined as never,
      {
        startProcessing: async (i: { documentId: string }) => void iniciados.push(i.documentId),
      } as never,
    );
    const docs = await getMigratorDb()
      .selectFrom("documents")
      .select(["id", "file_name"])
      .where("organization_id", "=", org.id)
      .execute();
    const id = (nome: string) => docs.find((d) => d.file_name === nome)!.id;
    await getMigratorDb()
      .insertInto("document_chunks")
      .values({
        organization_id: org.id,
        document_id: id("limpo.pdf"),
        chunk_index: 0,
        page: 1,
        start_offset: 0,
        end_offset: 4,
        text: "resto",
        embedding_model: "teste",
        embedding: `[${Array.from({ length: 1536 }, () => "0.1").join(",")}]`,
      })
      .execute();
    const r = await documents.reprocess(tenantOf(org), "dono@teste.cmcrm", id("limpo.pdf"));
    expect(r.status).toBe("processando");
    expect(iniciados).toEqual([id("limpo.pdf")]);
    await expect(
      documents.reprocess(tenantOf(org), "dono@teste.cmcrm", id("virus.pdf")),
    ).rejects.toThrow(/falha na leitura/);
  });
});
