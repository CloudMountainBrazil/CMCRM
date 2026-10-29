import { afterAll, describe, expect, it } from "vitest";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import { AccountFactsService } from "../../src/modules/account-intelligence/account-facts.service.js";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import type { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import type { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import type { HealthSeriesService } from "../../src/modules/shared/health-series.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * Obra F2 C4 (decisão do dono C4-6, 29/10/2026) — SOW/poder de compra COMPARÁVEIS entre
 * contas: `CompaniesService.list()` precisa ordenar e filtrar por
 * `account_intelligence_snapshots.sow_percent`/`purchasing_power_level` (migration 0093), com
 * "sem estimativa" SEMPRE ao fim da ordenação, nos dois sentidos (asc e desc) — Postgres só
 * faz isso de graça em ASC; em DESC o default é `NULLS FIRST`, por isso o `nulls last`
 * explícito em `applyListOrderBy`.
 *
 * `cnpjEnrichment`/`enrichment`/`healthSeries` são mocks vazios: `list()` nunca os chama —
 * só `accountIntelligence.viewerHasAiGovernance()`, quando `viewerEmail` é passado.
 */
describe("CompaniesService.list — SOW/poder de compra comparáveis (obra F2 C4)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  function buildService(): CompaniesService {
    const db = getAppDb();
    const accountIntelligence = new AccountIntelligenceService(
      db,
      new AiRunsService(db),
      new AccountFactsService(db),
      {} as unknown as never,
    );
    return new CompaniesService(
      db,
      {} as unknown as CnpjEnrichmentService,
      accountIntelligence,
      {} as unknown as EnrichmentService,
      {} as unknown as HealthSeriesService,
    );
  }

  /** Fixture direta (bypassa RLS, mesmo padrão de `createSyntheticCompany`) — não é o caminho real de escrita (já coberto por `account-intelligence-sow-purchasing-power.spec.ts`), só monta o estado para testar leitura/ordenação. */
  async function seedSnapshot(
    organizationId: string,
    companyId: string,
    sowPercent: number | null,
    purchasingPowerLevel: string | null,
  ) {
    await getMigratorDb()
      .insertInto("account_intelligence_snapshots")
      .values({
        organization_id: organizationId,
        company_id: companyId,
        sections: JSON.stringify({ executiveSummary: "fixture" }),
        sow_percent: sowPercent === null ? null : String(sowPercent),
        purchasing_power_level: purchasingPowerLevel,
      })
      .execute();
  }

  it('ordena por SOW asc/desc com "sem estimativa" sempre ao fim, nos dois sentidos', async () => {
    const org = await createSyntheticOrg("f2-c4-list-sow-sort");
    const tenant = tenantOf(org);
    const companyBaixo = await createSyntheticCompany(org, "Empresa SOW 20");
    const companyAlto = await createSyntheticCompany(org, "Empresa SOW 80");
    const companySemEstimativa = await createSyntheticCompany(org, "Empresa sem estimativa");
    await seedSnapshot(org.id, companyBaixo, 20, "baixo");
    await seedSnapshot(org.id, companyAlto, 80, "alto");
    // companySemEstimativa: nenhuma linha em account_intelligence_snapshots — LEFT JOIN nulo.

    const service = buildService();

    const asc = await service.list(tenant, undefined, { sortBy: "sow", sortDir: "asc" });
    expect(asc.map((row) => row.id)).toEqual([companyBaixo, companyAlto, companySemEstimativa]);

    const desc = await service.list(tenant, undefined, { sortBy: "sow", sortDir: "desc" });
    expect(desc.map((row) => row.id)).toEqual([companyAlto, companyBaixo, companySemEstimativa]);

    await deleteSyntheticOrg(org.id);
  });

  it('filtro "sem estimativa" devolve só quem não tem sow_percent (sem linha ou sentinela)', async () => {
    const org = await createSyntheticOrg("f2-c4-list-sow-filter");
    const tenant = tenantOf(org);
    const companyComEstimativa = await createSyntheticCompany(org, "Empresa com SOW");
    const companySemEstimativa = await createSyntheticCompany(org, "Empresa sem SOW");
    await seedSnapshot(org.id, companyComEstimativa, 45, "medio");

    const service = buildService();
    const result = await service.list(tenant, undefined, { sowSemEstimativa: true });

    expect(result.map((row) => row.id)).toEqual([companySemEstimativa]);

    await deleteSyntheticOrg(org.id);
  });

  it("faixa de SOW aplica só sobre estimativa real — nunca devolve quem está sem estimativa", async () => {
    const org = await createSyntheticOrg("f2-c4-list-sow-range");
    const tenant = tenantOf(org);
    const dentroDaFaixa = await createSyntheticCompany(org, "Empresa na faixa");
    const foraDaFaixa = await createSyntheticCompany(org, "Empresa fora da faixa");
    const semEstimativa = await createSyntheticCompany(org, "Empresa sem estimativa (faixa)");
    await seedSnapshot(org.id, dentroDaFaixa, 50, "medio");
    await seedSnapshot(org.id, foraDaFaixa, 5, "baixo");

    const service = buildService();
    const result = await service.list(tenant, undefined, { sowMin: 30, sowMax: 70 });

    expect(result.map((row) => row.id)).toEqual([dentroDaFaixa]);
    expect(result.map((row) => row.id)).not.toContain(semEstimativa);

    await deleteSyntheticOrg(org.id);
  });

  it("filtro por nível de poder de compra", async () => {
    const org = await createSyntheticOrg("f2-c4-list-pp-filter");
    const tenant = tenantOf(org);
    const alto = await createSyntheticCompany(org, "Empresa poder alto");
    const baixo = await createSyntheticCompany(org, "Empresa poder baixo");
    await seedSnapshot(org.id, alto, 10, "alto");
    await seedSnapshot(org.id, baixo, 10, "baixo");

    const service = buildService();
    const result = await service.list(tenant, undefined, { purchasingPowerLevel: "alto" });

    expect(result.map((row) => row.id)).toEqual([alto]);

    await deleteSyntheticOrg(org.id);
  });
});
