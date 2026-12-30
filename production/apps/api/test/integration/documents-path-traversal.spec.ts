import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
 * Regressão de CMCRM-P3-003 (Fase 3, segurança — Alto): antes desta correção, a chave de
 * storage era `documents/<id>/${input.fileName}` — `fileName` é o `filename` cru do
 * multipart, 100% controlado pelo cliente. Um upload com `fileName: "../<outroId>/evil"`
 * gravava fora da pasta esperada, podendo sobrescrever um documento já escaneado de outro
 * registro e servir conteúdo malicioso sob o veredito de antivírus dele. Corrigido:
 * `buildStorageKey()` nunca recebe `fileName`, só identificadores gerados pelo servidor.
 */
describe("documents: path traversal via fileName (CMCRM-P3-003)", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let storageRoot: string;
  let service: DocumentsService;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase03-doc-traversal");
    user = await createSyntheticUser(org, "uploader@doc-traversal.test", "member");
    storageRoot = mkdtempSync(join(tmpdir(), "cmcrm-fase3-doc-traversal-"));
    process.env.FILESYSTEM_STORAGE_ROOT = storageRoot;

    service = new DocumentsService(
      getAppDb(),
      {} as CompaniesService,
      {} as OpportunitiesService,
      { startProcessing: async () => undefined } as unknown as DocumentsTemporalClientService,
      {} as never,
    );
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(storageRoot, { recursive: true, force: true });
  });

  it("fileName com '../' não escapa da pasta do próprio documento nem carrega '..' na storage_key", async () => {
    const created = await service.upload(tenantOf(org, user), user.email, {
      fileName: "../../../etc/passwd",
      declaredMimeType: "text/plain",
      data: Buffer.from("conteudo de teste, nao sensivel"),
    });

    const row = await getMigratorDb()
      .selectFrom("documents")
      .select(["storage_key as storageKey", "file_name as fileName"])
      .where("id", "=", created.id)
      .executeTakeFirstOrThrow();

    // nome original preservado só como METADADO de exibição — nunca no path físico.
    expect(row.fileName).toBe("../../../etc/passwd");
    expect(row.storageKey).not.toContain("..");
    expect(row.storageKey).toMatch(new RegExp(`^documents/${created.id}/[0-9a-f-]{36}$`));

    // o arquivo físico está exatamente onde a storage_key diz, dentro do tenant — nunca em
    // /etc/passwd nem em qualquer caminho fora de storageRoot/<orgId>/documents/<id>/.
    const physicalPath = join(storageRoot, org.id, row.storageKey);
    expect(readFileSync(physicalPath, "utf-8")).toBe("conteudo de teste, nao sensivel");
  });

  it("dois uploads com fileName tentando colidir no mesmo alvo nunca se sobrescrevem", async () => {
    const first = await service.upload(tenantOf(org, user), user.email, {
      fileName: "relatorio.pdf",
      declaredMimeType: "application/pdf",
      data: Buffer.from("documento legitimo original"),
    });

    // achado real do security-reviewer: antes do fix, `../<idDoPrimeiro>/relatorio.pdf`
    // como fileName do SEGUNDO upload sobrescreveria o arquivo do primeiro.
    const second = await service.upload(tenantOf(org, user), user.email, {
      fileName: `../${first.id}/relatorio.pdf`,
      declaredMimeType: "application/pdf",
      data: Buffer.from("conteudo malicioso tentando sobrescrever o primeiro"),
    });

    const firstRow = await getMigratorDb()
      .selectFrom("documents")
      .select("storage_key as storageKey")
      .where("id", "=", first.id)
      .executeTakeFirstOrThrow();
    const firstPhysicalPath = join(storageRoot, org.id, firstRow.storageKey);

    expect(readFileSync(firstPhysicalPath, "utf-8")).toBe("documento legitimo original");
    expect(second.id).not.toBe(first.id);
  });
});
