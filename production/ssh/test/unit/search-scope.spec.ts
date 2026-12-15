import { afterAll, describe, expect, it } from "vitest";
import { SearchService } from "../../src/modules/search/search.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * doc 14 Fase 7 — a busca global (`GET /search`) reaplica o MESMO `resolveScopeCondition` de
 * `OpportunitiesService`/`LeadsService` (copiado, não importado — os dois são `private`).
 * Este teste prova, contra banco real, que um perfil `pre-vendas` NÃO vê pelo ⌘K uma
 * oportunidade que também não veria em `GET /opportunities` — a classe de bug que a Fase 5
 * encontrou e corrigiu em `list_open_opportunities_summary`/`health-trend` (doc 14 §5).
 */
describe("SearchService — recorte de visibilidade (doc 14 Fase 7)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("pre-vendas não vê oportunidade de outro dono; org_admin vê a mesma oportunidade", async () => {
    const org = await createSyntheticOrg("fase07-search-scope");
    const admin = await createSyntheticUser(org, "admin@fase07-search.test", "org_admin");
    const presalesUser = await createSyntheticUser(org, "presales@fase07-search.test", "member");
    await assignProfileBySlug(org, presalesUser.id, "pre-vendas");

    const uniqueName = "Oportunidade Zyxwvutrq Confidencial";
    const companyId = await createSyntheticCompany(org, "Empresa Busca Global Zyxwvutrq");
    const pipelineStage = await createSyntheticPipelineStage(org);
    const opportunity = await getMigratorDb()
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: uniqueName,
        company_id: companyId,
        pipeline_id: pipelineStage.pipelineId,
        stage_id: pipelineStage.stageId,
        value: "5000",
        owner_user_id: admin.id, // dono é o admin, NUNCA o pre-vendas
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const search = new SearchService(getAppDb());

    const asPresales = await search.search(
      tenantOf(org, presalesUser),
      presalesUser.email,
      "Zyxwvutrq",
    );
    expect(asPresales.some((r) => r.id === opportunity.id)).toBe(false);

    const asAdmin = await search.search(tenantOf(org, admin), admin.email, "Zyxwvutrq");
    expect(asAdmin.some((r) => r.id === opportunity.id)).toBe(true);

    await deleteSyntheticOrg(org.id);
  });

  it("string vazia não bate em nada e devolve lista vazia (nunca finge resultado)", async () => {
    const org = await createSyntheticOrg("fase07-search-empty");
    const admin = await createSyntheticUser(org, "admin@fase07-search-empty.test", "org_admin");
    const search = new SearchService(getAppDb());

    const results = await search.search(tenantOf(org, admin), admin.email, "   ");
    expect(results).toEqual([]);

    await deleteSyntheticOrg(org.id);
  });

  it("empresas são org-wide: qualquer perfil autenticado encontra (RLS por organização, sem recorte de dono)", async () => {
    const org = await createSyntheticOrg("fase07-search-company-scope");
    const presalesUser = await createSyntheticUser(
      org,
      "presales2@fase07-search-company.test",
      "member",
    );
    await assignProfileBySlug(org, presalesUser.id, "pre-vendas");

    const companyId = await createSyntheticCompany(org, "Empresa Org Wide Qwoieru");

    const search = new SearchService(getAppDb());
    const results = await search.search(tenantOf(org, presalesUser), presalesUser.email, "Qwoieru");
    expect(results.some((r) => r.id === companyId && r.type === "company")).toBe(true);

    await deleteSyntheticOrg(org.id);
  });
});
