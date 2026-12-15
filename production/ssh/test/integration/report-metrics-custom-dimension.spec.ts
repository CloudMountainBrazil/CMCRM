import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isValidCustomFieldDimensionId,
  parseCustomFieldReportDimensionId,
} from "../../src/modules/report-definitions/report-metrics.js";
import { CustomFieldDefinitionsService } from "../../src/modules/custom-fields/custom-field-definitions.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  withTenant,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). `isValidCustomFieldDimensionId`
 * nunca confia no texto que o usuário digitou — precisa do conjunto REAL de
 * `custom_field_definitions.id` da organização. Este teste prova as duas pontas com um campo
 * de verdade: aceito quando o conjunto é da PRÓPRIA organização, recusado quando é de outra.
 */
describe("report-metrics: dimensão custom:<field_id> (U-CRMB-22 onda 2)", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let userA: SyntheticUser;
  let definitions: CustomFieldDefinitionsService;
  let fieldAId: string;

  beforeAll(async () => {
    orgA = await createSyntheticOrg("qaf3-rpt-dim-a");
    orgB = await createSyntheticOrg("qaf3-rpt-dim-b");
    userA = await createSyntheticUser(orgA, "admin@qaf3-rpt-dim-a.test", "org_admin");
    definitions = new CustomFieldDefinitionsService(getAppDb());

    const field = await definitions.create(tenantOf(orgA, userA), {
      entityType: "opportunity",
      key: "valor_contrato_anual",
      label: "Valor de contrato anual",
      fieldType: "number",
    });
    fieldAId = field.id;
  });

  afterAll(async () => {
    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
    await closeTestDbConnections();
  });

  it("aceita custom:<id> quando o id pertence ao conjunto real da própria organização", async () => {
    // `custom_field_definitions` tem RLS forçado — sem `withTenant`, a leitura vem vazia
    // mesmo com `.where()` certo (current_org_id() indefinido fora de uma trx tenant-scoped).
    const ownFieldIds = await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      trx.selectFrom("custom_field_definitions").select(["id"]).execute(),
    );
    const organizationFieldIds = new Set(ownFieldIds.map((row) => row.id));

    expect(isValidCustomFieldDimensionId(`custom:${fieldAId}`, organizationFieldIds)).toBe(true);
  });

  it("recusa custom:<id> de outra organização — nunca confia no identificador do usuário", async () => {
    const orgBFieldIds = await withTenant(getAppDb(), tenantOf(orgB), (trx) =>
      trx.selectFrom("custom_field_definitions").select(["id"]).execute(),
    );
    const organizationBFieldIds = new Set(orgBFieldIds.map((row) => row.id));

    expect(isValidCustomFieldDimensionId(`custom:${fieldAId}`, organizationBFieldIds)).toBe(false);
  });

  it("parseCustomFieldReportDimensionId extrai o id só do formato custom:<uuid>", () => {
    expect(parseCustomFieldReportDimensionId(`custom:${fieldAId}`)).toBe(fieldAId);
    expect(parseCustomFieldReportDimensionId("estagio")).toBeNull();
  });
});
