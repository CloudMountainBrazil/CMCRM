import { BadRequestException } from "@nestjs/common";
import { afterAll, describe, expect, it } from "vitest";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { CustomFieldDefinitionsService } from "../../src/modules/custom-fields/custom-field-definitions.service.js";
import { CustomFieldValuesService } from "../../src/modules/custom-fields/custom-field-values.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * U-CRMB-22 FECHO (CMCRM-050, agregação de relatório por campo personalizado, dono
 * 09/11/2026, QA F3 sessão final). Prova as duas pontas do critério de aceite: (1) o
 * relatório agrupado por `custom:<id>` da PRÓPRIA organização devolve os totais certos
 * (soma de `value` das oportunidades abertas, por valor do campo personalizado); (2)
 * `custom:<id>` de OUTRA organização é recusado com 400, nunca uma distribuição vazia
 * (oráculo de existência cross-tenant). `AnalyticsService` é construído aqui só com as
 * dependências que `distributionByCustomField` de fato usa (`opportunities`/
 * `customFieldValues`, reais) — as demais 9 injeções não chamadas por este método ficam
 * `null as never`, mesmo padrão de `custom-field-values-visibility.spec.ts`.
 */
describe("AnalyticsService.distributionByCustomField (U-CRMB-22 FECHO)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("agrupa valor aberto por custom:<id> da própria organização com os totais certos", async () => {
    const org = await createSyntheticOrg("qaf3-rpt-custdim-a");
    const admin = await createSyntheticUser(org, "admin@qaf3-rpt-custdim-a.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa relatorio campo (QA F3)");
    const stage = await createSyntheticPipelineStage(org);

    const db = getAppDb();
    const definitions = new CustomFieldDefinitionsService(db);
    const field = await definitions.create(tenantOf(org, admin), {
      entityType: "opportunity",
      key: "porte_cliente",
      label: "Porte do cliente",
      fieldType: "select",
      options: ["Enterprise", "SMB"],
    });

    const presalesMudo = { avisarMudancaDaOportunidade: async () => undefined } as never;
    const opportunities = new OpportunitiesService(db, null as never, presalesMudo);
    const leads = { findById: async () => undefined } as never;
    const customFieldValues = new CustomFieldValuesService(db, opportunities, leads);

    const oppEnterprise1 = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Opp Enterprise 1",
    );
    const oppEnterprise2 = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Opp Enterprise 2",
    );
    const oppSmb = await createSyntheticOpportunity(org, companyId, stage, "Opp SMB");
    await createSyntheticOpportunity(org, companyId, stage, "Opp sem valor");

    await customFieldValues.setValue(
      tenantOf(org, admin),
      admin.email,
      "opportunity",
      oppEnterprise1,
      field.id,
      "Enterprise",
    );
    await customFieldValues.setValue(
      tenantOf(org, admin),
      admin.email,
      "opportunity",
      oppEnterprise2,
      field.id,
      "Enterprise",
    );
    await customFieldValues.setValue(
      tenantOf(org, admin),
      admin.email,
      "opportunity",
      oppSmb,
      field.id,
      "SMB",
    );

    const analytics = new AnalyticsService(
      opportunities,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      customFieldValues,
    );

    const distribution = await analytics.distributionByCustomField(
      tenantOf(org, admin),
      admin.email,
      field.id,
    );

    const byLabel = new Map(distribution.map((d) => [d.label, d.value]));
    expect(byLabel.get("Enterprise")).toBe(20000);
    expect(byLabel.get("SMB")).toBe(10000);
    // a 4a oportunidade (sem valor gravado no campo) cai no bucket "Sem valor", nunca soma
    // num bucket de rótulo errado nem é descartada em silêncio.
    expect(byLabel.get("Sem valor")).toBe(10000);

    await deleteSyntheticOrg(org.id);
  });

  it("recusa custom:<id> de outra organização com 400 — nunca distribuição vazia", async () => {
    const orgA = await createSyntheticOrg("qaf3-rpt-custdim-b1");
    const orgB = await createSyntheticOrg("qaf3-rpt-custdim-b2");
    const adminA = await createSyntheticUser(orgA, "admin@qaf3-rpt-custdim-b1.test", "org_admin");
    const adminB = await createSyntheticUser(orgB, "admin@qaf3-rpt-custdim-b2.test", "org_admin");

    const db = getAppDb();
    const definitions = new CustomFieldDefinitionsService(db);
    const fieldB = await definitions.create(tenantOf(orgB, adminB), {
      entityType: "opportunity",
      key: "campo_da_outra_org",
      label: "Campo da outra organização",
      fieldType: "text",
    });

    const presalesMudo = { avisarMudancaDaOportunidade: async () => undefined } as never;
    const opportunities = new OpportunitiesService(db, null as never, presalesMudo);
    const leads = { findById: async () => undefined } as never;
    const customFieldValues = new CustomFieldValuesService(db, opportunities, leads);
    const analytics = new AnalyticsService(
      opportunities,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      customFieldValues,
    );

    await expect(
      analytics.distributionByCustomField(tenantOf(orgA, adminA), adminA.email, fieldB.id),
    ).rejects.toBeInstanceOf(BadRequestException);

    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
  });
});
