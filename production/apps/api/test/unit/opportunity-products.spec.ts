import { afterAll, describe, expect, it } from "vitest";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { OpportunityProductsService } from "../../src/modules/opportunity-products/opportunity-products.service.js";
import { ProductsService } from "../../src/modules/products/products.service.js";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";
import { ApprovalTiersService } from "../../src/modules/permissions/approval-tiers.service.js";
import { ValueTrailService } from "../../src/modules/value-trail/value-trail.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProduct,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * F3 do programa CMCRM (aba Produtos da Oportunidade 360, migration 0080) — vínculo produto↔
 * oportunidade fora de uma proposta: CRUD do rascunho, isolamento de tenant e, sobretudo, a
 * regra de reconciliação com a aba Propostas: `promote()` recalcula o preço pelo catálogo
 * ATUAL (não pelo `estimatedPrice` congelado no rascunho) e marca os itens como histórico
 * read-only.
 */
describe("OpportunityProductsService (F3 — aba Produtos da Oportunidade 360)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  async function buildScenario(prefix: string) {
    const org = await createSyntheticOrg(prefix);
    const admin = await createSyntheticUser(org, `admin@${prefix}.test`, "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa teste produtos");
    const pipelineStage = await createSyntheticPipelineStage(org);
    const opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Negócio teste produtos",
    );
    const db = getAppDb();
    /*
     * F7 do doc 16: `OpportunitiesService` avisa o PreSales quando a oportunidade muda
     * (D27) — `ProposalsService.create()` chama `opportunities.update()` no fim (para
     * `latestProposalSummary`), e isso alcança o aviso. Mesmo dublê de
     * `ai-actions-undo.spec.ts`: não depende do outro produto para testar promoção.
     * `valueTrail` fica `null as never` — o caminho exercitado aqui não altera `value`.
     */
    const presalesMudo = { avisarMudancaDaOportunidade: async () => undefined } as never;
    const opportunities = new OpportunitiesService(db, null as never, presalesMudo);
    const products = new ProductsService(db);
    const approvalTiers = new ApprovalTiersService(db);
    const proposals = new ProposalsService(db, opportunities, products, approvalTiers);
    const valueTrail = new ValueTrailService(db);
    const opportunityProducts = new OpportunityProductsService(
      db,
      opportunities,
      products,
      proposals,
      valueTrail,
    );
    return { org, admin, companyId, opportunityId, opportunityProducts, products };
  }

  it("cria vínculo com quantidade/preço padrão herdados do catálogo quando não informados", async () => {
    const { org, admin, opportunityId, opportunityProducts } = await buildScenario(
      "fase03-op-produtos-defaults",
    );
    const productId = await createSyntheticProduct(org, "Licença Base", "199.90");

    const created = await opportunityProducts.create(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      null,
      { productId },
    );
    expect(created.quantity).toBe("1.00");
    expect(Number(created.estimatedPrice)).toBeCloseTo(199.9, 2);
    expect(created.promotedProposalId).toBeNull();

    const list = await opportunityProducts.list(tenantOf(org, admin), admin.email, opportunityId);
    expect(list).toHaveLength(1);
    expect(list[0].productId).toBe(productId);
    await deleteSyntheticOrg(org.id);
  });

  it("promote() migra os itens de rascunho para uma Proposta real, marca como histórico e recalcula o preço PELO CATÁLOGO ATUAL — nunca pelo estimatedPrice congelado", async () => {
    const { org, admin, opportunityId, opportunityProducts } = await buildScenario(
      "fase03-op-produtos-promote",
    );
    const productId = await createSyntheticProduct(org, "Licença Premium", "100.00");

    const item = await opportunityProducts.create(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      admin.id,
      { productId, quantity: 2, estimatedPrice: 100 },
    );

    // Achado de reconciliação (prompt da F3): o catálogo muda de preço DEPOIS do rascunho criado
    // — a Proposta promovida precisa refletir o preço real no momento da promoção, não a
    // estimativa antiga, mesmo princípio de fonte única de verdade de `value-trail.ts`.
    // `getMigratorDb()` (bypassa RLS), nunca `getAppDb()` sem `withTenant`: achado real de
    // outra fase (RLS forçada torna um UPDATE sem `current_org_id()` um no-op silencioso, 0
    // linhas afetadas, sem erro) — quase deixou este teste "passar" medindo o preço antigo.
    await getMigratorDb()
      .updateTable("products")
      .set({ reference_price: "150.00" })
      .where("id", "=", productId)
      .execute();

    const proposal = await opportunityProducts.promote(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
    );
    expect(proposal.items).toHaveLength(1);
    expect(Number(proposal.items[0].unitPrice)).toBeCloseTo(150, 2);
    expect(Number(proposal.items[0].quantity)).toBe(2);
    expect(Number(proposal.totalValue)).toBeCloseTo(300, 2);

    const listAfter = await opportunityProducts.list(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
    );
    expect(listAfter).toHaveLength(1);
    expect(listAfter[0].id).toBe(item.id);
    expect(listAfter[0].promotedProposalId).toBe(proposal.id);
    expect(listAfter[0].promotedProposalVersion).toBe(1);
    expect(listAfter[0].promotedAt).not.toBeNull();

    await deleteSyntheticOrg(org.id);
  });

  it("item já promovido é histórico read-only — update() e remove() recusam com 400", async () => {
    const { org, admin, opportunityId, opportunityProducts } = await buildScenario(
      "fase03-op-produtos-readonly",
    );
    const productId = await createSyntheticProduct(org, "Licença Standard", "50.00");
    const item = await opportunityProducts.create(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      null,
      { productId },
    );
    await opportunityProducts.promote(tenantOf(org, admin), admin.email, opportunityId);

    await expect(
      opportunityProducts.update(tenantOf(org, admin), admin.email, opportunityId, item.id, {
        quantity: 5,
      }),
    ).rejects.toThrow(/histórico read-only/);
    await expect(
      opportunityProducts.remove(tenantOf(org, admin), admin.email, opportunityId, item.id),
    ).rejects.toThrow(/histórico read-only/);

    await deleteSyntheticOrg(org.id);
  });

  it("promote() sem nenhum item de rascunho recusa com 400", async () => {
    const { org, admin, opportunityId, opportunityProducts } = await buildScenario(
      "fase03-op-produtos-promote-vazio",
    );
    await expect(
      opportunityProducts.promote(tenantOf(org, admin), admin.email, opportunityId),
    ).rejects.toThrow(/nenhum item de rascunho/);
    await deleteSyntheticOrg(org.id);
  });

  it("approvedBom() sem nenhuma proposta aprovada na trilha devolve { proposal: null } — nunca 404, nunca vazio em silêncio", async () => {
    const { org, admin, opportunityId, opportunityProducts } = await buildScenario(
      "fase03-op-produtos-bom-sem-aprovada",
    );
    const resultado = await opportunityProducts.approvedBom(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
    );
    expect(resultado).toEqual({ proposal: null });
    await deleteSyntheticOrg(org.id);
  });

  it("oportunidade inexistente/fora do tenant devolve 404 honesto, nunca confirma existência", async () => {
    const { org, admin, opportunityProducts } = await buildScenario("fase03-op-produtos-404");
    await expect(
      opportunityProducts.list(
        tenantOf(org, admin),
        admin.email,
        "00000000-0000-0000-0000-000000000000",
      ),
    ).rejects.toThrow(/não encontrada/);
    await deleteSyntheticOrg(org.id);
  });
});
