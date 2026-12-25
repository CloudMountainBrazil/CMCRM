import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditEventService } from "../../src/modules/audit/audit-event.service.js";
import type { PrivacyTemporalClientService } from "../../src/modules/privacy/privacy-temporal-client.service.js";
import { TenantExportJobService } from "../../src/modules/privacy/tenant-export-job.service.js";
import { canonicalizeExportData } from "../../src/modules/privacy/tenant-export.js";
import {
  expirarExportacao,
  runTenantExport,
} from "../../../../infra/temporal/src/privacy/tenant-export-run.js";
import { createHash } from "node:crypto";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Exportação da organização como trabalho do worker (25/12/2026): a API só pede; uma por vez;
 * cancela; o worker grava o arquivo em fluxo; a entrega exige arquivo pronto e no prazo; pedido,
 * término e entrega ficam na trilha.
 */
describe("exportação da organização pelo worker", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let raiz: string;
  let service: TenantExportJobService;
  const iniciadas: string[] = [];

  const contexto = () => ({ organizationId: org.id, actorUserId: admin.id });
  const trilha = async () =>
    (
      await getMigratorDb()
        .selectFrom("audit_log")
        .select("action")
        .where("organization_id", "=", org.id)
        .where("action", "like", "privacy.export%")
        .execute()
    ).map((l) => l.action);
  const rodar = (exportId: string) =>
    runTenantExport({
      db: getAppDb(),
      storageRoot: raiz,
      input: { organizationId: org.id, exportId, actorUserId: admin.id },
      aoProgredir: async () => undefined,
    });

  beforeAll(async () => {
    raiz = await mkdtemp(join(tmpdir(), "exportacao-"));
    process.env.FILESYSTEM_STORAGE_ROOT = raiz;
    org = await createSyntheticOrg("export-job");
    admin = await createSyntheticUser(org, "admin@export-job.test", "org_admin");
    await createSyntheticCompany(org, "Empresa do arquivo");
    const temporal = {
      startTenantExport: async (i: { exportId: string }) => void iniciadas.push(i.exportId),
    } as unknown as PrivacyTemporalClientService;
    service = new TenantExportJobService(getAppDb(), temporal, new AuditEventService(getAppDb()));
  });

  afterAll(async () => {
    await rm(raiz, { recursive: true, force: true });
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("uma por vez, e o cancelamento impede o worker de gerar o arquivo", async () => {
    const pedida = await service.pedir(contexto());
    expect(pedida.status).toBe("preparando");
    expect(iniciadas).toEqual([pedida.id]);
    await expect(service.pedir(contexto())).rejects.toBeInstanceOf(ConflictException);
    await expect(service.entregar(contexto(), pedida.id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await service.cancelar(contexto(), pedida.id)).status).toBe("cancelado");
    expect(await rodar(pedida.id)).toBe("cancelado");
    expect(await trilha()).toContain("privacy.export.cancelled");
  });

  it("gera, entrega, confere o código e apaga no fim do prazo", async () => {
    const pedida = await service.pedir(contexto());
    expect(await rodar(pedida.id)).toBe("pronto");
    const pronta = await service.ultima(contexto());
    expect(pronta?.status).toBe("pronto");
    const entrega = await service.entregar(contexto(), pedida.id);
    entrega.arquivo.destroy();
    const caminho = join(raiz, org.id, "exports", `${pedida.id}.json`);
    const file = JSON.parse(await readFile(caminho, "utf8"));
    expect(file.data.companies[0].name).toBe("Empresa do arquivo");
    expect(file.data.users[0]).not.toHaveProperty("password_hash");
    expect(createHash("sha256").update(canonicalizeExportData(file.data)).digest("hex")).toBe(
      file.manifest.checksumSha256,
    );
    expect(await trilha()).toEqual(
      expect.arrayContaining([
        "privacy.export",
        "privacy.export.completed",
        "privacy.export.delivered",
      ]),
    );
    await expirarExportacao(getAppDb(), raiz, {
      organizationId: org.id,
      exportId: pedida.id,
      actorUserId: admin.id,
    });
    await expect(service.entregar(contexto(), pedida.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(readFile(caminho)).rejects.toThrow();
  });
});
