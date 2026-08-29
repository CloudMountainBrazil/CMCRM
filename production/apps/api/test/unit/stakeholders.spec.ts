import { afterAll, describe, expect, it } from "vitest";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { StakeholdersService } from "../../src/modules/stakeholders/stakeholders.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  linkSyntheticCompanyPerson,
  seedSyntheticTaxonomyTerm,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * F2 do programa CMCRM (aba Stakeholders da Oportunidade 360, migration 0079) — CRUD completo
 * do vínculo pessoa↔oportunidade: candidatos automáticos (nunca confirmados sem clique),
 * confirmação explícita com herança de sugestão, edição, remoção (desconfirmação) e isolamento
 * de tenant.
 */
describe("StakeholdersService (F2 — aba Stakeholders da Oportunidade 360)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  async function buildScenario(prefix: string) {
    const org = await createSyntheticOrg(prefix);
    const admin = await createSyntheticUser(org, `admin@${prefix}.test`, "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa teste stakeholders");
    const pipelineStage = await createSyntheticPipelineStage(org);
    const opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Negócio teste stakeholders",
    );
    const db = getAppDb();
    const opportunities = new OpportunitiesService(db);
    const stakeholders = new StakeholdersService(db, opportunities);
    return { org, admin, companyId, opportunityId, stakeholders };
  }

  it("contato da empresa aparece como CANDIDATO, nunca como stakeholder confirmado, até um clique explícito", async () => {
    const { org, admin, companyId, opportunityId, stakeholders } = await buildScenario(
      "fase02-stakeholders-candidato",
    );
    const personId = await createSyntheticPerson(org, "Maria Contato", [], {
      influence: "alta",
      decisionRole: "decisor-tecnico",
      stance: "promotor",
    });
    await linkSyntheticCompanyPerson(org, companyId, personId);

    const candidates = await stakeholders.listCandidates(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].personId).toBe(personId);
    // Sugestão herdada do cadastro de empresa — visível, mas ainda não é um stakeholder real.
    expect(candidates[0].suggestedInfluence).toBe("alta");
    expect(candidates[0].suggestedRole).toBe("decisor-tecnico");
    expect(candidates[0].suggestedStance).toBe("promotor");

    const confirmed = await stakeholders.list(tenantOf(org, admin), admin.email, opportunityId);
    expect(confirmed).toHaveLength(0);

    await deleteSyntheticOrg(org.id);
  });

  it("confirmação explícita cria o vínculo com os campos herdados ou ajustados; candidato sai da lista de candidatos", async () => {
    const { org, admin, companyId, opportunityId, stakeholders } = await buildScenario(
      "fase02-stakeholders-confirma",
    );
    await seedSyntheticTaxonomyTerm(org, "contact_influence", "media", "Influência média");
    const personId = await createSyntheticPerson(org, "João Candidato", [], {
      influence: "alta",
      decisionRole: "comprador",
    });
    await linkSyntheticCompanyPerson(org, companyId, personId);

    const created = await stakeholders.confirm(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      admin.id,
      { personId, influence: "media", role: "comprador", interest: "alto" },
    );
    expect(created.personId).toBe(personId);
    expect(created.influence).toBe("media");
    expect(created.interest).toBe("alto");
    expect(created.confirmedByUserId).toBe(admin.id);

    const candidatesAfter = await stakeholders.listCandidates(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
    );
    expect(candidatesAfter).toHaveLength(0);

    const confirmedList = await stakeholders.list(tenantOf(org, admin), admin.email, opportunityId);
    expect(confirmedList).toHaveLength(1);
    expect(confirmedList[0].id).toBe(created.id);

    await deleteSyntheticOrg(org.id);
  });

  it("não confirma a mesma pessoa duas vezes na mesma oportunidade (conflito real, não silencioso)", async () => {
    const { org, admin, companyId, opportunityId, stakeholders } = await buildScenario(
      "fase02-stakeholders-duplicado",
    );
    const personId = await createSyntheticPerson(org, "Pessoa Duplicada");
    await linkSyntheticCompanyPerson(org, companyId, personId);

    await stakeholders.confirm(tenantOf(org, admin), admin.email, opportunityId, admin.id, {
      personId,
    });

    await expect(
      stakeholders.confirm(tenantOf(org, admin), admin.email, opportunityId, admin.id, {
        personId,
      }),
    ).rejects.toMatchObject({ status: 409 });

    await deleteSyntheticOrg(org.id);
  });

  it("rejeita confirmar pessoa que não está vinculada à empresa da oportunidade", async () => {
    const { org, admin, opportunityId, stakeholders } = await buildScenario(
      "fase02-stakeholders-sem-vinculo",
    );
    const personId = await createSyntheticPerson(org, "Pessoa Sem Vínculo");

    await expect(
      stakeholders.confirm(tenantOf(org, admin), admin.email, opportunityId, admin.id, {
        personId,
      }),
    ).rejects.toMatchObject({ status: 400 });

    await deleteSyntheticOrg(org.id);
  });

  it("edita campos de um stakeholder confirmado (influence/interest/stance/role)", async () => {
    const { org, admin, companyId, opportunityId, stakeholders } = await buildScenario(
      "fase02-stakeholders-edita",
    );
    const personId = await createSyntheticPerson(org, "Pessoa Editável");
    await linkSyntheticCompanyPerson(org, companyId, personId);
    const created = await stakeholders.confirm(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      admin.id,
      { personId, interest: "baixo" },
    );

    const updated = await stakeholders.update(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      created.id,
      { interest: "alto", role: "usuario" },
    );
    expect(updated.interest).toBe("alto");
    expect(updated.role).toBe("usuario");

    await deleteSyntheticOrg(org.id);
  });

  it("remove (desconfirma) um stakeholder — pessoa volta a aparecer como candidato", async () => {
    const { org, admin, companyId, opportunityId, stakeholders } = await buildScenario(
      "fase02-stakeholders-remove",
    );
    const personId = await createSyntheticPerson(org, "Pessoa Removível");
    await linkSyntheticCompanyPerson(org, companyId, personId);
    const created = await stakeholders.confirm(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      admin.id,
      { personId },
    );

    await stakeholders.remove(tenantOf(org, admin), admin.email, opportunityId, created.id);

    const confirmedAfter = await stakeholders.list(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
    );
    expect(confirmedAfter).toHaveLength(0);
    const candidatesAfter = await stakeholders.listCandidates(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
    );
    expect(candidatesAfter).toHaveLength(1);
    expect(candidatesAfter[0].personId).toBe(personId);

    await deleteSyntheticOrg(org.id);
  });

  it("reportsToPersonId só aceita outro stakeholder já confirmado NESTA oportunidade", async () => {
    const { org, admin, companyId, opportunityId, stakeholders } = await buildScenario(
      "fase02-stakeholders-hierarquia",
    );
    const managerId = await createSyntheticPerson(org, "Gestora");
    const analystId = await createSyntheticPerson(org, "Analista");
    await linkSyntheticCompanyPerson(org, companyId, managerId);
    await linkSyntheticCompanyPerson(org, companyId, analystId);

    // Ainda candidato (não confirmado) — reportsTo deve rejeitar.
    await expect(
      stakeholders.confirm(tenantOf(org, admin), admin.email, opportunityId, admin.id, {
        personId: analystId,
        reportsToPersonId: managerId,
      }),
    ).rejects.toMatchObject({ status: 400 });

    await stakeholders.confirm(tenantOf(org, admin), admin.email, opportunityId, admin.id, {
      personId: managerId,
    });
    const analyst = await stakeholders.confirm(
      tenantOf(org, admin),
      admin.email,
      opportunityId,
      admin.id,
      { personId: analystId, reportsToPersonId: managerId },
    );
    expect(analyst.reportsToPersonId).toBe(managerId);
    expect(analyst.reportsToPersonName).toBe("Gestora");

    await deleteSyntheticOrg(org.id);
  });

  it("stakeholder de outra organização: 404 honesto, nunca confirma existência cross-tenant", async () => {
    const orgA = await buildScenario("fase02-stakeholders-org-a");
    const orgB = await buildScenario("fase02-stakeholders-org-b");

    const personId = await createSyntheticPerson(orgA.org, "Pessoa Org A");
    await linkSyntheticCompanyPerson(orgA.org, orgA.companyId, personId);
    const created = await orgA.stakeholders.confirm(
      tenantOf(orgA.org, orgA.admin),
      orgA.admin.email,
      orgA.opportunityId,
      orgA.admin.id,
      { personId },
    );

    await expect(
      orgB.stakeholders.update(
        tenantOf(orgB.org, orgB.admin),
        orgB.admin.email,
        orgB.opportunityId,
        created.id,
        { interest: "alto" },
      ),
    ).rejects.toMatchObject({ status: 404 });

    await deleteSyntheticOrg(orgA.org.id);
    await deleteSyntheticOrg(orgB.org.id);
  });
});
