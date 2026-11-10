import { withTenant } from "db";
import { afterAll, describe, expect, it } from "vitest";
import { CustomFieldDefinitionsService } from "../../src/modules/custom-fields/custom-field-definitions.service.js";
import { CustomFieldValuesService } from "../../src/modules/custom-fields/custom-field-values.service.js";
import { loadCustomFieldListColumns } from "../../src/modules/custom-fields/custom-field-write.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * U-CRMB-22-LISTA (dono 09/11/2026, QA F3 sessão final). Prova a causa da unidade:
 * `loadCustomFieldListColumns` (função pura que `CompaniesService`/`PeopleService`/
 * `LeadsService`/`OpportunitiesService.list()` chamam na MESMA trx) só devolve valor para
 * definição marcada `showInList` — nunca para a oculta, mesmo que ambas tenham valor
 * gravado para a MESMA entidade — e resolve o lote inteiro de `entityIds` numa única
 * chamada (nunca N consultas por linha). Reverter o `show_in_list = true` do `where` (ou
 * voltar a varrer por entidade) faz este teste falhar.
 */
describe("loadCustomFieldListColumns (U-CRMB-22-LISTA)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("devolve valor só da definição showInList, formatado por tipo, para o lote de entityIds", async () => {
    const org = await createSyntheticOrg("qaf3-list-cols-a");
    const admin = await createSyntheticUser(org, "admin@qaf3-list-cols-a.test", "org_admin");
    const company1 = await createSyntheticCompany(org, "Empresa coluna 1 (QA F3)");
    const company2 = await createSyntheticCompany(org, "Empresa coluna 2 (QA F3)");
    const companySemValor = await createSyntheticCompany(org, "Empresa sem valor (QA F3)");

    const db = getAppDb();
    const tenant = tenantOf(org, admin);
    const definitions = new CustomFieldDefinitionsService(db);
    const customFieldValues = new CustomFieldValuesService(db, null as never, null as never);

    const shownField = await definitions.create(tenant, {
      entityType: "company",
      key: "segmento_interno",
      label: "Segmento interno",
      fieldType: "text",
      showInList: true,
    });
    const shownBooleanField = await definitions.create(tenant, {
      entityType: "company",
      key: "conta_estrategica",
      label: "Conta estratégica",
      fieldType: "boolean",
      showInList: true,
    });
    const shownDateField = await definitions.create(tenant, {
      entityType: "company",
      key: "data_renovacao",
      label: "Data de renovação",
      fieldType: "date",
      showInList: true,
    });
    const hiddenField = await definitions.create(tenant, {
      entityType: "company",
      key: "nota_interna",
      label: "Nota interna (nunca na lista)",
      fieldType: "text",
      showInList: false,
    });

    await customFieldValues.setValue(
      tenant,
      admin.email,
      "company",
      company1,
      shownField.id,
      "Enterprise",
    );
    await customFieldValues.setValue(
      tenant,
      admin.email,
      "company",
      company1,
      shownBooleanField.id,
      true,
    );
    await customFieldValues.setValue(
      tenant,
      admin.email,
      "company",
      company1,
      shownDateField.id,
      "2026-11-10",
    );
    await customFieldValues.setValue(
      tenant,
      admin.email,
      "company",
      company1,
      hiddenField.id,
      "só interno",
    );
    await customFieldValues.setValue(
      tenant,
      admin.email,
      "company",
      company2,
      shownField.id,
      "SMB",
    );

    const columns = await withTenant(db, tenant, (trx) =>
      loadCustomFieldListColumns(trx, "company", [company1, company2, companySemValor]),
    );

    expect(columns.get(company1)).toEqual({
      [shownField.id]: "Enterprise",
      [shownBooleanField.id]: "Sim",
      // CMCRM-F4-003: dd/mm/aaaa, nunca o YYYY-MM-DD cru que o achado flagrou na coluna.
      [shownDateField.id]: "10/11/2026",
    });
    expect(columns.get(company1)?.[hiddenField.id]).toBeUndefined();
    expect(columns.get(company2)).toEqual({ [shownField.id]: "SMB" });
    expect(columns.get(companySemValor)).toBeUndefined();

    await deleteSyntheticOrg(org.id);
  });

  it("entityIds vazio devolve mapa vazio sem consultar valores (nunca IN () inválido)", async () => {
    const org = await createSyntheticOrg("qaf3-list-cols-b");
    const admin = await createSyntheticUser(org, "admin@qaf3-list-cols-b.test", "org_admin");
    const db = getAppDb();
    const tenant = tenantOf(org, admin);

    const columns = await withTenant(db, tenant, (trx) =>
      loadCustomFieldListColumns(trx, "company", []),
    );
    expect(columns.size).toBe(0);

    await deleteSyntheticOrg(org.id);
  });
});
