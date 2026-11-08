import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpException } from "@nestjs/common";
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

/**
 * CMCRM-031 (QA E2E 08/11/2026): um arquivo com cabeçalho de executável ("MZ") e extensão/
 * Content-Type declarados como `.pdf` era aceito no upload -- a detecção por magic bytes só
 * rodava depois, no worker do Temporal, e a divergência nunca virava recusa, virava falha de
 * activity (texto em inglês "Activity task failed" vazando pra tela). Regressão: a detecção
 * agora roda na API, antes de qualquer gravação, e recusa com 422 em pt-BR.
 */
describe("documents: divergência declarado x detectado por magic bytes (CMCRM-031)", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let storageRoot: string;
  let service: DocumentsService;

  beforeAll(async () => {
    org = await createSyntheticOrg("qa-f1-doc-mime");
    user = await createSyntheticUser(org, "uploader@doc-mime.test", "member");
    storageRoot = mkdtempSync(join(tmpdir(), "cmcrm-qa-f1-doc-mime-"));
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

  it("executável com cabeçalho MZ declarado como application/pdf é recusado com 422 em pt-BR, sem criar documento", async () => {
    const executavelDisfarcado = Buffer.concat([
      Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]), // cabeçalho MZ (PE/DOS)
      Buffer.from("resto do executavel, irrelevante para o teste"),
    ]);

    try {
      await service.upload(tenantOf(org, user), user.email, {
        fileName: "edital.pdf",
        declaredMimeType: "application/pdf",
        data: executavelDisfarcado,
      });
      expect.unreachable("deveria ter recusado com HttpException (422)");
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      const http = err as HttpException;
      expect(http.getStatus()).toBe(422);
      const body = http.getResponse() as { message?: string };
      expect(body.message).toContain("edital.pdf");
      expect(body.message).toContain("não corresponde ao tipo declarado");
      expect(body.message).not.toContain("Activity task failed");
    }

    const rows = await getMigratorDb()
      .selectFrom("documents")
      .select("id")
      .where("organization_id", "=", org.id)
      .execute();
    expect(rows).toHaveLength(0);
  });

  it("PDF real declarado como application/pdf é aceito normalmente (sem falso positivo)", async () => {
    const pdfReal = Buffer.concat([
      Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]), // "%PDF-1.4"
      Buffer.from("conteudo irrelevante para este teste"),
    ]);

    const created = await service.upload(tenantOf(org, user), user.email, {
      fileName: "proposta.pdf",
      declaredMimeType: "application/pdf",
      data: pdfReal,
    });

    expect(created.id).toBeTruthy();
    const row = await getMigratorDb()
      .selectFrom("documents")
      .select(["detected_mime_type as detectedMimeType", "declared_mime_type as declaredMimeType"])
      .where("id", "=", created.id)
      .executeTakeFirstOrThrow();
    expect(row.detectedMimeType).toBe("application/pdf");
    expect(row.declaredMimeType).toBe("application/pdf");
  });
});
