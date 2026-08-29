import { afterAll, describe, expect, it } from "vitest";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { CompanyProductsService } from "../../src/modules/company-products/company-products.service.js";
import { ProductsService } from "../../src/modules/products/products.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticProduct,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * F3 do programa CMCRM (aba Produtos da Empresa 360, migration 0080) — vínculo produto↔empresa,
 * puro registro/histórico de relacionamento: CRUD completo e isolamento de tenant. Distinto de
 * `OpportunityProductsService`: NUNCA promove a Proposta (sem `promote()`, sem colunas de
 * promoção na tabela).
 */
describe("CompanyProductsService (F3 — aba Produtos da Empresa 360)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  async function buildScenario(prefix: string) {
    const org = await createSyntheticOrg(prefix);
    const admin = await createSyntheticUser(org, `admin@${prefix}.test`, "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa teste produtos");
    const db = getAppDb();
    const companies = new CompaniesService(db);
    const products = new ProductsService(db);
    const companyProducts = new CompanyProductsService(db, companies, products);
    return { org, admin, companyId, companyProducts };
  }

  it("vincula um produto do catálogo com quantidade/preço padrão e lista o vínculo", async () => {
    const { org, admin, companyId, companyProducts } = await buildScenario(
      "fase03-empresa-produtos-cria",
    );
    const productId = await createSyntheticProduct(org, "Suporte Anual", "1200.00");

    const created = await companyProducts.create(tenantOf(org, admin), companyId, admin.id, {
      productId,
    });
    expect(created.quantity).toBe("1.00");
    expect(Number(created.estimatedPrice)).toBeCloseTo(1200, 2);
    expect(created.productName).toBe("Suporte Anual");

    const list = await companyProducts.list(tenantOf(org, admin), companyId);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(created.id);

    await deleteSyntheticOrg(org.id);
  });

  it("edita quantidade/preço/observações — productId permanece imutável (não faz parte do payload de update)", async () => {
    const { org, admin, companyId, companyProducts } = await buildScenario(
      "fase03-empresa-produtos-edita",
    );
    const productId = await createSyntheticProduct(org, "Consultoria", "500.00");
    const created = await companyProducts.create(tenantOf(org, admin), companyId, admin.id, {
      productId,
      quantity: 1,
      estimatedPrice: 500,
    });

    const updated = await companyProducts.update(tenantOf(org, admin), companyId, created.id, {
      quantity: 3,
      notes: "Renovação anual combinada",
    });
    expect(updated.quantity).toBe("3.00");
    expect(updated.notes).toBe("Renovação anual combinada");
    expect(updated.productId).toBe(productId);

    await deleteSyntheticOrg(org.id);
  });

  it("remove o vínculo e devolve { removed: true } — achado real da F2, DELETE nunca com corpo vazio", async () => {
    const { org, admin, companyId, companyProducts } = await buildScenario(
      "fase03-empresa-produtos-remove",
    );
    const productId = await createSyntheticProduct(org, "Onboarding", "300.00");
    const created = await companyProducts.create(tenantOf(org, admin), companyId, admin.id, {
      productId,
    });

    const result = await companyProducts.remove(tenantOf(org, admin), companyId, created.id);
    expect(result).toEqual({ removed: true });

    const list = await companyProducts.list(tenantOf(org, admin), companyId);
    expect(list).toHaveLength(0);

    await deleteSyntheticOrg(org.id);
  });

  it("empresa inexistente/fora do tenant devolve 404 honesto, nunca confirma existência", async () => {
    const { org, admin, companyProducts } = await buildScenario("fase03-empresa-produtos-404");
    await expect(
      companyProducts.list(tenantOf(org, admin), "00000000-0000-0000-0000-000000000000"),
    ).rejects.toThrow(/não encontrada/);
    await deleteSyntheticOrg(org.id);
  });

  it("isolamento de tenant: vínculo de uma organização não aparece na listagem de outra", async () => {
    const scenarioA = await buildScenario("fase03-empresa-produtos-tenant-a");
    const scenarioB = await buildScenario("fase03-empresa-produtos-tenant-b");
    const productId = await createSyntheticProduct(scenarioA.org, "Produto A", "10.00");
    await scenarioA.companyProducts.create(
      tenantOf(scenarioA.org, scenarioA.admin),
      scenarioA.companyId,
      scenarioA.admin.id,
      { productId },
    );

    await expect(
      scenarioB.companyProducts.list(tenantOf(scenarioB.org, scenarioB.admin), scenarioA.companyId),
    ).rejects.toThrow(/não encontrada/);

    await deleteSyntheticOrg(scenarioA.org.id);
    await deleteSyntheticOrg(scenarioB.org.id);
  });
});
