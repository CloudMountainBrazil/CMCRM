import { BadRequestException } from "@nestjs/common";
import { afterAll, describe, expect, it } from "vitest";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { CustomFieldDefinitionsService } from "../../src/modules/custom-fields/custom-field-definitions.service.js";
import { CustomFieldValuesService } from "../../src/modules/custom-fields/custom-field-values.service.js";
import { AutomationRulesService } from "../../src/modules/automations/automation-rules.service.js";
import { enqueueAutomationRuns } from "../../src/modules/automations/automation-enqueue.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import type { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import type { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import type { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import type { HealthSeriesService } from "../../src/modules/shared/health-series.service.js";
import type { PresalesService } from "../../src/modules/presales/presales.service.js";
import type { ValueTrailService } from "../../src/modules/value-trail/value-trail.service.js";
import { withTenant } from "db";
import {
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
 * U-CRMB-22 onda 4 (CMCRM-050, D-CAMPOS-CRM/D-AUTOMACOES, dono 09/11/2026) — GANCHOS reais
 * (create/update/moveStage das 4 entidades chamando `enqueueAutomationRuns`/
 * `setManyCustomFieldsOnCreate` na MESMA transação) + FILTRO DE LISTA por campo
 * personalizado. Prova de integração contra o Postgres de teste REAL desta worktree.
 *
 * Escopo desta suíte: só o lado APPS/API (enfileirar). Quem EXECUTA a ação (criar a linha
 * real em `tasks`) é `infra-temporal` — processo independentemente deployável, sem pacote
 * de workspace compartilhado com `apps/api` (mesmo motivo documentado em
 * `automations.constants.ts` para `enviar_email`/`chamar_webhook`) — já testado isoladamente
 * lá. "gera uma tarefa" aqui se prova pelo `automation_runs` pendente da regra certa, não
 * pela linha em `tasks`.
 */
const presalesMudo = {
  avisarMudancaDaOportunidade: async () => undefined,
} as unknown as PresalesService;
const valueTrailMudo = {
  registrarValorInicialNaTransacao: async () => undefined,
  registrarNaTransacao: async () => undefined,
} as unknown as ValueTrailService;

function buildCompaniesService(): CompaniesService {
  const db = getAppDb();
  const opportunities = new OpportunitiesService(db, valueTrailMudo, presalesMudo);
  const leads = new LeadsService(db, opportunities, null as never);
  return new CompaniesService(
    db,
    { tryEnrich: async () => null } as unknown as CnpjEnrichmentService,
    {} as AccountIntelligenceService,
    {} as EnrichmentService,
    {} as HealthSeriesService,
    new CustomFieldValuesService(db, opportunities, leads),
  );
}

function buildOpportunitiesService(): OpportunitiesService {
  return new OpportunitiesService(getAppDb(), valueTrailMudo, presalesMudo);
}

describe("custom-fields + automations — GANCHOS reais (U-CRMB-22 onda 4)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("criar empresa com regra 'registro criado → criar tarefa' enfileira UMA automation_runs; reenfileirar o mesmo disparo não duplica", async () => {
    const org = await createSyntheticOrg("qaf3-hooks-create-task");
    try {
      const admin = await createSyntheticUser(org, "admin@qaf3-hooks.test", "org_admin");
      const rules = new AutomationRulesService(getAppDb());
      const rule = await rules.create(tenantOf(org, admin), {
        name: "Tarefa de boas-vindas",
        entityType: "company",
        triggerType: "registro_criado",
        actionType: "criar_tarefa",
        actionPayload: { title: "Ligar para a empresa nova" },
      });

      const companies = buildCompaniesService();
      const created = await companies.create(tenantOf(org, admin), admin.email, {
        name: "Empresa Gancho Criar Tarefa",
      } as never);

      const runs1 = await withTenant(getAppDb(), tenantOf(org, admin), (trx) =>
        trx
          .selectFrom("automation_runs")
          .select(["id", "status", "idempotency_key as idempotencyKey"])
          .where("rule_id", "=", rule.id)
          .where("entity_id", "=", created.id)
          .execute(),
      );
      expect(runs1).toHaveLength(1);
      expect(runs1[0]!.status).toBe("pendente");

      // "reexecutar não duplica": reenfileirar o MESMO disparo (mesmo dedupeToken = id da
      // empresa, mesma convenção usada pelo gancho de `create()`) é um no-op — a chave de
      // idempotência (`INSERT ... ON CONFLICT DO NOTHING`) é quem garante isso, não uma
      // checagem em memória.
      await withTenant(getAppDb(), tenantOf(org, admin), (trx) =>
        enqueueAutomationRuns(trx, org.id, {
          entityType: "company",
          entityId: created.id,
          triggerType: "registro_criado",
          snapshot: {},
          dedupeToken: created.id,
          triggerEvent: "company.created",
        }),
      );
      const runs2 = await withTenant(getAppDb(), tenantOf(org, admin), (trx) =>
        trx
          .selectFrom("automation_runs")
          .select(["id"])
          .where("rule_id", "=", rule.id)
          .where("entity_id", "=", created.id)
          .execute(),
      );
      expect(runs2).toHaveLength(1);
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("mover etapa dispara a regra de mudança de etapa (mudanca_etapa, só opportunity)", async () => {
    const org = await createSyntheticOrg("qaf3-hooks-move-stage");
    try {
      const admin = await createSyntheticUser(org, "admin@qaf3-hooks.test", "org_admin");
      const rules = new AutomationRulesService(getAppDb());
      const rule = await rules.create(tenantOf(org, admin), {
        name: "Avisar mudança de etapa",
        entityType: "opportunity",
        triggerType: "mudanca_etapa",
        actionType: "notificar",
        actionPayload: {
          target: "org_admins",
          title: "Oportunidade mudou de etapa",
          route: "/opportunities",
        },
      });

      const companyId = await createSyntheticCompany(org, "Empresa Gancho Mover Etapa");
      const stageA = await createSyntheticPipelineStage(org);
      const stageB = await getMigratorDb()
        .insertInto("stages")
        .values({
          organization_id: org.id,
          pipeline_id: stageA.pipelineId,
          key: "qualificacao",
          name: "Qualificação",
          stage_order: 2,
          type: "aberta",
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      const opportunities = buildOpportunitiesService();
      const created = await opportunities.create(tenantOf(org, admin), admin.email, {
        name: "Negócio Gancho Mover Etapa",
        companyId,
        pipelineId: stageA.pipelineId,
        stageId: stageA.stageId,
      } as never);

      await opportunities.moveStage(tenantOf(org, admin), admin.email, created.id, {
        stageId: stageB.id,
      } as never);

      const runs = await withTenant(getAppDb(), tenantOf(org, admin), (trx) =>
        trx
          .selectFrom("automation_runs")
          .select(["id"])
          .where("rule_id", "=", rule.id)
          .where("entity_id", "=", created.id)
          .execute(),
      );
      expect(runs).toHaveLength(1);
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("condição por vertical compara com a vertical da oportunidade", async () => {
    const org = await createSyntheticOrg("hooks-vertical");
    try {
      const admin = await createSyntheticUser(org, "admin@hooks-vertical.test", "org_admin");
      const vertical = await getMigratorDb()
        .insertInto("verticals")
        .values({ organization_id: org.id, name: "Saúde", name_key: "saude" })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      const rule = await new AutomationRulesService(getAppDb()).create(tenantOf(org, admin), {
        name: "Só saúde",
        entityType: "opportunity",
        triggerType: "registro_criado",
        condition: { field: "vertical_id", op: "eq", value: vertical.id },
        actionType: "criar_tarefa",
        actionPayload: { title: "Ligar" },
      });
      const companyId = await createSyntheticCompany(org, "Empresa Vertical");
      const stage = await createSyntheticPipelineStage(org);
      const opportunities = buildOpportunitiesService();
      const base = { companyId, pipelineId: stage.pipelineId, stageId: stage.stageId };
      const comVertical = await opportunities.create(tenantOf(org, admin), admin.email, {
        ...base,
        name: "Com vertical",
        verticalId: vertical.id,
      } as never);
      await opportunities.create(tenantOf(org, admin), admin.email, {
        ...base,
        name: "Sem vertical",
      } as never);

      const runs = await withTenant(getAppDb(), tenantOf(org, admin), (trx) =>
        trx
          .selectFrom("automation_runs")
          .select(["entity_id as entityId"])
          .where("rule_id", "=", rule.id)
          .execute(),
      );
      expect(runs).toEqual([{ entityId: comVertical.id }]);
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("campo personalizado obrigatório ausente no create — 400 em pt-BR", async () => {
    const org = await createSyntheticOrg("qaf3-hooks-required-create");
    try {
      const admin = await createSyntheticUser(org, "admin@qaf3-hooks.test", "org_admin");
      const definitions = new CustomFieldDefinitionsService(getAppDb());
      await definitions.create(tenantOf(org, admin), {
        entityType: "company",
        key: "segmento_obrigatorio",
        label: "Segmento obrigatório",
        fieldType: "text",
        required: true,
      });

      const companies = buildCompaniesService();
      let erro: unknown;
      try {
        await companies.create(tenantOf(org, admin), admin.email, {
          name: "Empresa Sem Campo Obrigatório",
        } as never);
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(BadRequestException);
      expect((erro as BadRequestException).message).toContain("campo obrigatório");

      // caminho feliz: enviando o valor, cria normalmente.
      const definitionId = (await definitions.list(tenantOf(org, admin), "company"))[0]!.id;
      const created = await companies.create(tenantOf(org, admin), admin.email, {
        name: "Empresa Com Campo Obrigatório",
        customFields: { [definitionId]: "sudeste" },
      } as never);
      expect(created.id).toBeDefined();
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("filtro de lista por campo personalizado devolve só os registros certos e recusa definição de outra organização", async () => {
    const orgA = await createSyntheticOrg("qaf3-hooks-list-filter-a");
    const orgB = await createSyntheticOrg("qaf3-hooks-list-filter-b");
    try {
      const adminA = await createSyntheticUser(orgA, "admin@qaf3-hooks-a.test", "org_admin");
      const adminB = await createSyntheticUser(orgB, "admin@qaf3-hooks-b.test", "org_admin");
      const definitionsA = new CustomFieldDefinitionsService(getAppDb());
      const defA = await definitionsA.create(tenantOf(orgA, adminA), {
        entityType: "company",
        key: "plano",
        label: "Plano",
        fieldType: "text",
      });
      const defB = await definitionsA.create(tenantOf(orgB, adminB), {
        entityType: "company",
        key: "plano",
        label: "Plano",
        fieldType: "text",
      });

      const companies = buildCompaniesService();
      const comPremium = await companies.create(tenantOf(orgA, adminA), adminA.email, {
        name: "Empresa Plano Premium",
        customFields: { [defA.id]: "premium" },
      } as never);
      await companies.create(tenantOf(orgA, adminA), adminA.email, {
        name: "Empresa Plano Básico",
        customFields: { [defA.id]: "basico" },
      } as never);

      const encontradas = await companies.list(tenantOf(orgA, adminA), undefined, {
        customFieldId: defA.id,
        customFieldValue: "premium",
      });
      expect(encontradas.map((c) => c.id)).toEqual([comPremium.id]);

      let erro: unknown;
      try {
        await companies.list(tenantOf(orgA, adminA), undefined, {
          customFieldId: defB.id,
          customFieldValue: "premium",
        });
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(BadRequestException);
    } finally {
      await deleteSyntheticOrg(orgA.id);
      await deleteSyntheticOrg(orgB.id);
    }
  });

  it("registro arquivado não dispara regra de mudança de campo", async () => {
    const org = await createSyntheticOrg("qaf3-hooks-archived-no-trigger");
    try {
      const admin = await createSyntheticUser(org, "admin@qaf3-hooks.test", "org_admin");
      const rules = new AutomationRulesService(getAppDb());
      const rule = await rules.create(tenantOf(org, admin), {
        name: "Avisar mudança de setor",
        entityType: "company",
        triggerType: "mudanca_campo",
        triggerField: "sector",
        actionType: "notificar",
        actionPayload: {
          target: "org_admins",
          title: "Setor mudou",
          route: "/companies",
        },
      });

      const companies = buildCompaniesService();
      const created = await companies.create(tenantOf(org, admin), admin.email, {
        name: "Empresa Arquivada Sem Disparo",
        sector: "servicos",
      } as never);
      await companies.update(tenantOf(org), created.id, { archived: true } as never);

      await companies.update(tenantOf(org), created.id, { sector: "industria" } as never);

      const runs = await withTenant(getAppDb(), tenantOf(org, admin), (trx) =>
        trx
          .selectFrom("automation_runs")
          .select(["id"])
          .where("rule_id", "=", rule.id)
          .where("entity_id", "=", created.id)
          .execute(),
      );
      expect(runs).toHaveLength(0);
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("campo personalizado mudou: a condição sobre campo nativo vale; testar e validar a condição", async () => {
    const org = await createSyntheticOrg("hooks-blocos");
    const outra = await createSyntheticOrg("hooks-blocos-b");
    try {
      const admin = await createSyntheticUser(org, "admin@hooks-blocos.test", "org_admin");
      const adminB = await createSyntheticUser(outra, "admin@hooks-blocos-b.test", "org_admin");
      const db = getAppDb();
      const definicao = await new CustomFieldDefinitionsService(db).create(tenantOf(org, admin), {
        entityType: "company",
        key: "porte",
        label: "Porte",
        fieldType: "text",
      } as never);
      const rules = new AutomationRulesService(db);
      const condition = { field: "sector", op: "eq" as const, value: "saude" };
      const base = {
        name: "Porte mudou na saúde",
        entityType: "company" as const,
        triggerType: "mudanca_campo" as const,
        triggerField: `custom:${definicao.id}`,
        actionType: "criar_tarefa" as const,
        actionPayload: { title: "Revisar" },
      };
      const rule = await rules.create(tenantOf(org, admin), { ...base, condition });
      expect(rule.condition).toEqual(condition);

      const companies = buildCompaniesService();
      const created = await companies.create(tenantOf(org, admin), admin.email, {
        name: "Clínica Fictícia",
        sector: "saude",
      } as never);
      const opportunities = buildOpportunitiesService();
      const leads = new LeadsService(db, opportunities, null as never);
      await new CustomFieldValuesService(db, opportunities, leads).setValue(
        tenantOf(org, admin),
        admin.email,
        "company",
        created.id,
        definicao.id,
        "grande",
      );
      const contarRuns = () =>
        withTenant(db, tenantOf(org, admin), (trx) =>
          trx.selectFrom("automation_runs").select(["id"]).where("rule_id", "=", rule.id).execute(),
        );
      expect(await contarRuns()).toHaveLength(1);

      const pedido = {
        entityType: "company" as const,
        triggerType: "mudanca_campo" as const,
        entityId: created.id,
        condition: { any: [condition, { field: "name", op: "contains" as const, value: "xyz" }] },
      };
      const teste = await rules.simulate(tenantOf(org, admin), pedido);
      expect(teste.passou).toBe(true);
      expect(teste.condicao?.filhos?.map((f) => [f.passou, f.valor])).toEqual([
        [true, "saude"],
        [false, "Clínica Fictícia"],
      ]);
      // testar não enfileira nada, e outra organização não enxerga o registro
      expect(await contarRuns()).toHaveLength(1);
      await expect(rules.simulate(tenantOf(outra, adminB), pedido)).rejects.toThrow(
        "registro não encontrado",
      );

      for (const ruim of [{ all: "x" }, { field: "sector", op: "like", value: "a" }]) {
        await expect(
          rules.create(tenantOf(org, admin), { ...base, condition: ruim as never }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
    } finally {
      await deleteSyntheticOrg(org.id);
      await deleteSyntheticOrg(outra.id);
    }
  });
});
