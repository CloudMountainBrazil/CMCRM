import { BadRequestException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AutomationRulesService } from "../../src/modules/automations/automation-rules.service.js";
import { CustomFieldDefinitionsService } from "../../src/modules/custom-fields/custom-field-definitions.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

describe("automação 'chegar a data': cadastro e teste", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let admin: SyntheticUser;
  let adminDaOutra: SyntheticUser;
  let empresa: string;
  let campo: string;
  let texto: string;
  let rules: AutomationRulesService;
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  );

  beforeAll(async () => {
    org = await createSyntheticOrg("auto-data-a");
    outra = await createSyntheticOrg("auto-data-b");
    admin = await createSyntheticUser(org, "admin@auto-data-a.test", "org_admin");
    adminDaOutra = await createSyntheticUser(outra, "admin@auto-data-b.test", "org_admin");
    empresa = await createSyntheticCompany(org, "Empresa Fictícia");
    rules = new AutomationRulesService(getAppDb());
    const campos = new CustomFieldDefinitionsService(getAppDb());
    const criar = async (key: string, fieldType: string) =>
      (
        await campos.create(tenantOf(org, admin), {
          entityType: "company",
          key,
          label: key,
          fieldType,
        } as never)
      ).id;
    campo = await criar("renovacao", "date");
    texto = await criar("apelido", "text");
    await getMigratorDb()
      .insertInto("custom_field_values")
      .values({
        organization_id: org.id,
        field_definition_id: campo,
        entity_type: "company",
        entity_id: empresa,
        value_date: hoje,
      })
      .execute();
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  const nova = () => ({
    name: "Renovação chegando",
    entityType: "company" as const,
    triggerType: "chegar_data" as const,
    triggerField: `custom:${campo}`,
    triggerDays: 0,
    actionType: "criar_tarefa" as const,
    actionPayload: { title: "Tratar a renovação" },
  });
  const ativadaEm = async (id: string) =>
    (
      await getMigratorDb()
        .selectFrom("automation_rules")
        .select("trigger_activated_at")
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).trigger_activated_at!.getTime();

  it("aceita só campo de data do próprio tipo e da própria organização", async () => {
    const t = tenantOf(org, admin);
    for (const triggerField of [`custom:${texto}`, "name", "expected_close_date"]) {
      await expect(rules.create(t, { ...nova(), triggerField })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    await expect(rules.create(tenantOf(outra, adminDaOutra), nova())).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const regra = await rules.create(t, nova());
    expect(regra.triggerDays).toBe(0);
  });

  it("religar ou trocar o prazo renova a ativação; só renomear não", async () => {
    const t = tenantOf(org, admin);
    const regra = await rules.create(t, nova());
    const passo = async (dto: Record<string, unknown>) => {
      await new Promise((ok) => setTimeout(ok, 15));
      await rules.update(t, regra.id, dto);
      return ativadaEm(regra.id);
    };
    const criada = await ativadaEm(regra.id);
    expect(await passo({ name: "Outro nome", triggerDays: 0, enabled: true })).toBe(criada);
    const desligada = await passo({ enabled: false });
    expect(desligada).toBe(criada);
    const religada = await passo({ enabled: true });
    expect(religada).toBeGreaterThan(criada);
    expect(await passo({ triggerDays: -5 })).toBeGreaterThan(religada);
  });

  it("'Testar' conta quantos a regra pegaria hoje, sem gravar; a outra organização conta zero", async () => {
    const teste = {
      entityType: "company" as const,
      triggerType: "chegar_data" as const,
      triggerField: `custom:${campo}`,
      triggerDays: 0,
    };
    const contar = async () => (await rules.simulate(tenantOf(org, admin), teste)).pegariaHoje;
    expect(await contar()).toBe(1);
    expect(
      (await rules.simulate(tenantOf(org, admin), { ...teste, triggerDays: -1 })).pegariaHoje,
    ).toBe(0);
    await expect(rules.simulate(tenantOf(outra, adminDaOutra), teste)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const runs = await getMigratorDb()
      .selectFrom("automation_runs")
      .select("id")
      .where("organization_id", "=", org.id)
      .execute();
    expect(runs).toHaveLength(0);
  });
});
