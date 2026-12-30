import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForbiddenException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import type { DocumentsTemporalClientService } from "../../src/modules/documents/documents-temporal-client.service.js";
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

/** Arquivo de teste padrão da indústria (EICAR): inofensivo, todo antivírus o reconhece. */
const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

/**
 * A-C-07 (SEGINFO, MEDIUM-HIGH; dono 06/12/2026): "arquivo reprovado no scan nunca pode gerar
 * URL". Só o veredito `clean` libera: em análise, reprovado ou com erro não se baixa (A08, L7).
 * O veredito do ClamAV é gravado pelo worker; o teste grava o mesmo estado que ele grava.
 */
describe("documents: o download respeita o scan (A-C-07)", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let storageRoot: string;
  let service: DocumentsService;

  beforeAll(async () => {
    org = await createSyntheticOrg("g3-doc-scan");
    user = await createSyntheticUser(org, "dono@g3-doc-scan.test", "org_admin");
    storageRoot = mkdtempSync(join(tmpdir(), "cmcrm-g3-doc-scan-"));
    process.env.FILESYSTEM_STORAGE_ROOT = storageRoot;
    service = new DocumentsService(
      getAppDb(),
      {} as CompaniesService,
      {} as OpportunitiesService,
      { startProcessing: async () => undefined } as unknown as DocumentsTemporalClientService,
    );
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(storageRoot, { recursive: true, force: true });
  });

  async function subir(nome: string, conteudo: string) {
    return service.upload(tenantOf(org, user), user.email, {
      fileName: nome,
      declaredMimeType: "text/plain",
      data: Buffer.from(conteudo),
    });
  }

  async function marcar(id: string, status: string, scanVerdict: string | null) {
    await getMigratorDb()
      .updateTable("documents")
      .set({ status, scan_verdict: scanVerdict })
      .where("id", "=", id)
      .execute();
  }

  it("EICAR reprovado no scan (infectado): não baixa", async () => {
    const doc = await subir("eicar.txt", EICAR);
    await marcar(doc.id, "infectado", "infected");
    await expect(service.download(tenantOf(org, user), user.email, doc.id)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("falha do próprio scan (verdict error): não baixa", async () => {
    const doc = await subir("falha.txt", "conteudo qualquer");
    await marcar(doc.id, "falha", "error");
    await expect(service.download(tenantOf(org, user), user.email, doc.id)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("em análise, antes do veredito: não baixa", async () => {
    const doc = await subir("processando.txt", "conteudo limpo");
    await marcar(doc.id, "processando", null);
    await expect(service.download(tenantOf(org, user), user.email, doc.id)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("aprovado pelo antivírus e ilegível para o leitor: baixa os bytes, com o nome do arquivo", async () => {
    const doc = await subir("ilegivel.txt", "conteudo ilegivel");
    await marcar(doc.id, "falha", "clean");
    const file = await service.download(tenantOf(org, user), user.email, doc.id);
    expect(file.data.length).toBeGreaterThan(0);
    expect(file.fileName).toBe(doc.fileName);
  });

  it("processado e limpo: baixa os bytes, com o nome do arquivo", async () => {
    const doc = await subir("limpo.txt", "conteudo limpo");
    await marcar(doc.id, "processado", "clean");
    const file = await service.download(tenantOf(org, user), user.email, doc.id);
    expect(file.data.length).toBeGreaterThan(0);
    expect(file.fileName).toBe(doc.fileName);
  });
});
