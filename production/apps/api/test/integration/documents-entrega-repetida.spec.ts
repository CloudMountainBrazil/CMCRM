import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { DocumentDispatchService } from "../../src/modules/documents/document-dispatch.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import type {
  DocumentProcessingWorkflowInput,
  DocumentsTemporalClientService,
} from "../../src/modules/documents/documents-temporal-client.service.js";
import type { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** L6/F06: a mesma entrega não duplica documento, e o que não foi despachado é retomado. */
describe("documents: entrega repetida e retomada do envio", () => {
  let org: SyntheticOrg;
  let ana: SyntheticUser;
  let bia: SyntheticUser;
  let root: string;
  let service: DocumentsService;
  let dispatcher: DocumentDispatchService;
  let fora = false;
  const iniciados: string[] = [];
  const temporal = {
    startProcessing: async (input: DocumentProcessingWorkflowInput) => {
      if (fora) throw new Error("Temporal fora do ar");
      iniciados.push(input.documentId);
    },
  } as unknown as DocumentsTemporalClientService;

  const enviar = (user: SyntheticUser, texto: string) =>
    service.upload(tenantOf(org, user), user.email, {
      fileName: "notas.txt",
      declaredMimeType: "text/plain",
      data: Buffer.from(texto),
    });

  beforeAll(async () => {
    org = await createSyntheticOrg("l6-entrega");
    ana = await createSyntheticUser(org, "ana@l6-entrega.test", "member");
    bia = await createSyntheticUser(org, "bia@l6-entrega.test", "member");
    root = mkdtempSync(join(tmpdir(), "cmcrm-l6-entrega-"));
    process.env.FILESYSTEM_STORAGE_ROOT = root;
    service = new DocumentsService(
      getAppDb(),
      {} as CompaniesService,
      {} as OpportunitiesService,
      temporal,
      {} as never,
    );
    dispatcher = new DocumentDispatchService(getAppDb(), temporal);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(root, { recursive: true, force: true });
  });

  it("duas entregas simultâneas do mesmo arquivo pela mesma pessoa viram um documento", async () => {
    const [a, b] = await Promise.all([enviar(ana, "edital um"), enviar(ana, "edital um")]);
    expect(b.id).toBe(a.id);
    expect(iniciados.filter((id) => id === a.id)).toHaveLength(1);
  });

  it("outra pessoa não recebe o documento alheio, mesmo com o mesmo conteúdo", async () => {
    const a = await enviar(ana, "edital dois");
    const b = await enviar(bia, "edital dois");
    expect(b.id).not.toBe(a.id);
  });

  it("Temporal fora do ar: o envio é aceito e o agendador retoma depois", async () => {
    fora = true;
    const doc = await enviar(ana, "edital três");
    expect(doc.status).toBe("processando");
    fora = false;
    await dispatcher.recover();
    expect(iniciados).not.toContain(doc.id); // ainda dentro do prazo de espera
    await getMigratorDb()
      .updateTable("documents")
      .set({ dispatch_due_at: new Date(Date.now() - 1000).toISOString() })
      .where("id", "=", doc.id)
      .execute();
    await dispatcher.recover();
    expect(iniciados.filter((id) => id === doc.id)).toHaveLength(1);
  });

  it("documento que já estava em processando na instalação é retomado sozinho", async () => {
    const doc = await enviar(ana, "edital da versão anterior");
    // Linha anterior à migração 0187: sem data de despacho.
    await getMigratorDb()
      .updateTable("documents")
      .set({ dispatch_due_at: null, created_at: new Date(Date.now() - 600_000).toISOString() })
      .where("id", "=", doc.id)
      .execute();
    iniciados.length = 0;
    await dispatcher.recover();
    expect(iniciados).toEqual([doc.id]);
  });
});
