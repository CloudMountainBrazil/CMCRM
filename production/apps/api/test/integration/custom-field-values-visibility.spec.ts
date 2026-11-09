import { NotFoundException } from "@nestjs/common";
import { afterAll, describe, expect, it } from "vitest";
import { CustomFieldDefinitionsService } from "../../src/modules/custom-fields/custom-field-definitions.service.js";
import { CustomFieldValuesService } from "../../src/modules/custom-fields/custom-field-values.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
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
 * U-CRMB-22-VISIBILIDADE (achado da revisão de segurança sobre ebb86fa1, 09/11/2026).
 * `CustomFieldValuesService.listForEntity`/`setValue` só confirmavam tenant (RLS) antes desta
 * unidade — para `opportunity`, que tem recorte de visibilidade por dono/equipe
 * (`OpportunitiesService.resolveScopeCondition`, perfil `pre-vendas` só vê o que é seu), um
 * `pre-vendas` conseguia ler/gravar o valor de campo personalizado de uma oportunidade de
 * OUTRO dono — mesma classe de bug já medida para a busca global em `search-scope.spec.ts`
 * (doc 14 Fase 7), agora para o valor de campo personalizado. A correção REUSA
 * `OpportunitiesService.findById` (nunca duplica `resolveScopeCondition`) — este teste prova
 * o reuso: o viewer fora de escopo recebe o MESMO 404 que já recebia em `GET /opportunities/
 * :id`, agora também em `GET /custom-field-values/opportunity/:id` e no `PUT` do valor.
 */
describe("custom-field-values — recorte de visibilidade reusado de opportunity (U-CRMB-22-VISIBILIDADE)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("pre-vendas não lê/grava campo personalizado de oportunidade de outro dono; vê/grava a própria; org_admin vê as duas", async () => {
    const org = await createSyntheticOrg("qaf3-cfv-vis");
    const admin = await createSyntheticUser(org, "admin@qaf3-cfv-vis.test", "org_admin");
    const presalesUser = await createSyntheticUser(org, "presales@qaf3-cfv-vis.test", "member");
    await assignProfileBySlug(org, presalesUser.id, "pre-vendas");

    const companyId = await createSyntheticCompany(org, "Empresa visibilidade campo (QA F3)");
    const pipelineStage = await createSyntheticPipelineStage(org);

    const ownedByAdmin = await getMigratorDb()
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: "Oportunidade do admin (QA F3 visibilidade)",
        company_id: companyId,
        pipeline_id: pipelineStage.pipelineId,
        stage_id: pipelineStage.stageId,
        value: "1000",
        owner_user_id: admin.id,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const ownedByPresales = await getMigratorDb()
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: "Oportunidade do pre-vendas (QA F3 visibilidade)",
        company_id: companyId,
        pipeline_id: pipelineStage.pipelineId,
        stage_id: pipelineStage.stageId,
        value: "2000",
        owner_user_id: presalesUser.id,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const db = getAppDb();
    const definitions = new CustomFieldDefinitionsService(db);
    const def = await definitions.create(tenantOf(org, admin), {
      entityType: "opportunity",
      key: "risco_interno",
      label: "Risco interno",
      fieldType: "text",
    });

    const presalesMudo = { avisarMudancaDaOportunidade: async () => undefined } as never;
    const opportunities = new OpportunitiesService(db, null as never, presalesMudo);
    const leads = new LeadsService(db, opportunities, null as never);
    const values = new CustomFieldValuesService(db, opportunities, leads);

    // pre-vendas NÃO vê nem grava o campo da oportunidade do admin — mesmo 404 por escopo que
    // `OpportunitiesService.findById` já devolveria para `GET /opportunities/:id`.
    await expect(
      values.listForEntity(
        tenantOf(org, presalesUser),
        presalesUser.email,
        "opportunity",
        ownedByAdmin.id,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      values.setValue(
        tenantOf(org, presalesUser),
        presalesUser.email,
        "opportunity",
        ownedByAdmin.id,
        def.id,
        "alto",
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    // pre-vendas VÊ e GRAVA o campo da PRÓPRIA oportunidade — não é bloqueio geral, é escopo.
    await values.setValue(
      tenantOf(org, presalesUser),
      presalesUser.email,
      "opportunity",
      ownedByPresales.id,
      def.id,
      "baixo",
    );
    const ownList = await values.listForEntity(
      tenantOf(org, presalesUser),
      presalesUser.email,
      "opportunity",
      ownedByPresales.id,
    );
    expect(ownList.find((v) => v.fieldDefinitionId === def.id)?.value).toBe("baixo");

    // org_admin vê as duas (resolveScopeCondition devolve null para org_admin).
    const adminSeesAdminOwned = await values.listForEntity(
      tenantOf(org, admin),
      admin.email,
      "opportunity",
      ownedByAdmin.id,
    );
    expect(adminSeesAdminOwned).toBeDefined();
    const adminSeesPresalesOwned = await values.listForEntity(
      tenantOf(org, admin),
      admin.email,
      "opportunity",
      ownedByPresales.id,
    );
    expect(adminSeesPresalesOwned.find((v) => v.fieldDefinitionId === def.id)?.value).toBe("baixo");

    await deleteSyntheticOrg(org.id);
  });
});
