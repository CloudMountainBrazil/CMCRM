import { NotFoundException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AutomationRulesService } from "../../src/modules/automations/automation-rules.service.js";
import { enqueueAutomationRuns } from "../../src/modules/automations/automation-enqueue.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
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
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). `AutomationRulesService`
 * instanciado direto com `getAppDb()` (role `cmcrm_app`, RLS forçado) — mesmo caminho de
 * `custom-fields.spec.ts` (onda 1): provar isolamento por um filtro de `WHERE` na aplicação
 * não provaria nada sobre a RLS real das migrations 0113/0114.
 */
describe("automations (U-CRMB-22 onda 2)", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let userA: SyntheticUser;
  let userB: SyntheticUser;
  let companyA: string;
  let rules: AutomationRulesService;

  beforeAll(async () => {
    orgA = await createSyntheticOrg("qaf3-auto-a");
    orgB = await createSyntheticOrg("qaf3-auto-b");
    userA = await createSyntheticUser(orgA, "admin@qaf3-auto-a.test", "org_admin");
    userB = await createSyntheticUser(orgB, "admin@qaf3-auto-b.test", "org_admin");
    companyA = await createSyntheticCompany(orgA, "Empresa A (QA F3 automação)");
    rules = new AutomationRulesService(getAppDb());
  });

  afterAll(async () => {
    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
    await closeTestDbConnections();
  });

  /** RLS força `current_org_id()` — sem `withTenant`, a leitura de `automation_runs` sempre vem vazia, mesmo com `.where()` certo. */
  async function countRunsForRule(ruleId: string): Promise<number> {
    const rows = await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      trx.selectFrom("automation_runs").select(["id"]).where("rule_id", "=", ruleId).execute(),
    );
    return rows.length;
  }

  it("RLS: organização B não lê nem lista regra da organização A", async () => {
    const rule = await rules.create(tenantOf(orgA, userA), {
      name: "Tarefa de boas-vindas",
      entityType: "company",
      triggerType: "registro_criado",
      actionType: "criar_tarefa",
      actionPayload: { title: "Ligar para a empresa nova" },
    });

    await expect(rules.findById(tenantOf(orgB, userB), rule.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const listB = await rules.list(tenantOf(orgB, userB), "company");
    expect(listB.map((r) => r.id)).not.toContain(rule.id);
  });

  it("condição falsa: enqueueAutomationRuns não grava run nenhum para a regra", async () => {
    const rule = await rules.create(tenantOf(orgA, userA), {
      name: "Só para empresa do setor indústria",
      entityType: "company",
      triggerType: "registro_criado",
      condition: { field: "sector", op: "eq", value: "industria" },
      actionType: "criar_tarefa",
      actionPayload: { title: "Revisar empresa industrial" },
    });

    // Nota: `enqueueAutomationRuns` avalia TODAS as regras candidatas de (org, entityType,
    // triggerType) — nesta suíte, a regra do teste anterior (condição nula, sempre verdadeira)
    // também é candidata e É enfileirada; por isso a asserção certa é sobre O RUN DESTA
    // regra especificamente, nunca sobre `result.enqueued` agregado.
    await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      enqueueAutomationRuns(trx, orgA.id, {
        entityType: "company",
        entityId: companyA,
        triggerType: "registro_criado",
        snapshot: { sector: "servicos" },
        dedupeToken: "automations-spec-condicao-falsa",
        triggerEvent: "company.created",
      }),
    );

    expect(await countRunsForRule(rule.id)).toBe(0);
  });

  it("enfileirar o mesmo disparo duas vezes cria só UM automation_runs (idempotency_key UNIQUE)", async () => {
    const rule = await rules.create(tenantOf(orgA, userA), {
      name: "Toda empresa nova (teste idempotência)",
      entityType: "company",
      triggerType: "registro_criado",
      actionType: "criar_tarefa",
      actionPayload: { title: "Ligar para a empresa nova (idempotência)" },
    });

    const params = {
      entityType: "company" as const,
      entityId: companyA,
      triggerType: "registro_criado" as const,
      snapshot: {},
      dedupeToken: "automations-spec-dedupe-unico",
      triggerEvent: "company.created",
    };

    // Mesma nota do teste anterior: outras regras candidatas desta suíte também enfileiram
    // (`result.enqueued` agregado não isola), a asserção certa é "exatamente 1 run PARA ESTA
    // regra", chamando `enqueueAutomationRuns` duas vezes com o MESMO `dedupeToken`.
    await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      enqueueAutomationRuns(trx, orgA.id, params),
    );
    await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      enqueueAutomationRuns(trx, orgA.id, params),
    );

    expect(await countRunsForRule(rule.id)).toBe(1);
  });
});
