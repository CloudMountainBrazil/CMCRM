import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import type { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import type { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import type { HealthSeriesService } from "../../src/modules/shared/health-series.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * U-CRMB-13 (QA F2, 08/11/2026, CMCRM-032): `CompaniesService.importCsv` gravava direto, sem
 * prévia nem confirmação, e NENHUM ponto do caminho validava o dígito verificador do CNPJ — só
 * "coluna 'nome' vazia" era checado. Duas provas: (1) linha com CNPJ de dígito inválido é
 * ignorada (nunca grava), linha válida importa normal; (2) `dryRun: true` devolve a MESMA
 * prévia sem tocar o banco — nada aparece na organização até a confirmação (`dryRun: false`).
 */
describe("CompaniesService.importCsv valida CNPJ e separa prévia de confirmação (U-CRMB-13/CMCRM-032)", () => {
  let org: SyntheticOrg;
  let service: CompaniesService;

  beforeAll(async () => {
    org = await createSyntheticOrg("qa-f2-import-csv");
    service = new CompaniesService(
      getAppDb(),
      { tryEnrich: async () => null } as unknown as CnpjEnrichmentService,
      {} as AccountIntelligenceService,
      {} as EnrichmentService,
      {} as HealthSeriesService,
    );
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("ignora a linha com CNPJ de dígito verificador inválido e importa só a linha válida", async () => {
    const csv =
      "nome,cnpj\n" +
      "Empresa Com CNPJ Valido,11.222.333/0001-81\n" +
      "Empresa Com CNPJ Invalido,11.111.111/1111-11\n";

    const result = await service.importCsv(tenantOf(org), csv);

    expect(result.imported).toBe(1);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]).toMatchObject({ row: 3 });
    expect(result.skipped[0]!.reason).toContain("CNPJ inválido");

    const rows = await getMigratorDb()
      .selectFrom("companies")
      .select(["name"])
      .where("organization_id", "=", org.id)
      .execute();
    expect(rows.map((r) => r.name)).toEqual(["Empresa Com CNPJ Valido"]);
  });

  it("dryRun:true devolve a mesma prévia e NÃO grava nada; confirmar (dryRun:false) depois grava de verdade", async () => {
    const csv = "nome,cnpj\nEmpresa Dry Run,11.444.777/0001-61\n";

    const preview = await service.importCsv(tenantOf(org), csv, { dryRun: true });
    expect(preview.imported).toBe(1);
    expect(preview.skipped).toHaveLength(0);

    const antesDeConfirmar = await getMigratorDb()
      .selectFrom("companies")
      .select(["id"])
      .where("organization_id", "=", org.id)
      .where("name", "=", "Empresa Dry Run")
      .execute();
    expect(antesDeConfirmar).toHaveLength(0);

    const confirmado = await service.importCsv(tenantOf(org), csv);
    expect(confirmado.imported).toBe(1);

    const depoisDeConfirmar = await getMigratorDb()
      .selectFrom("companies")
      .select(["id"])
      .where("organization_id", "=", org.id)
      .where("name", "=", "Empresa Dry Run")
      .execute();
    expect(depoisDeConfirmar).toHaveLength(1);
  });
});
