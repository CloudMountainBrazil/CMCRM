import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { afterAll, describe, expect, it } from "vitest";
import type { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import type { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { EconomicGroupsService } from "../../src/modules/economic-groups/economic-groups.service.js";
import type { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import type { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import type { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import type { HealthSeriesService } from "../../src/modules/shared/health-series.service.js";
import type { ActivitiesService } from "../../src/modules/activities/activities.service.js";
import type { DocumentsService } from "../../src/modules/documents/documents.service.js";
import type { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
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
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * D-ARQUIVAR (decisão do dono, 09/11/2026, QA F3 CMCRM-059, unidade U-CRMB-04) — prova de
 * integração contra o Postgres de teste REAL desta worktree (nunca mock de banco): os 5
 * cenários do critério de aceite do contrato, um por `it`.
 */
function buildCompaniesService(): CompaniesService {
  return new CompaniesService(
    getAppDb(),
    { tryEnrich: async () => null } as unknown as CnpjEnrichmentService,
    {} as AccountIntelligenceService,
    {} as EnrichmentService,
    {} as HealthSeriesService,
  );
}

function buildPeopleService(): PeopleService {
  return new PeopleService(getAppDb(), {} as HealthSeriesService);
}

function buildTasksService(): TasksService {
  return new TasksService(
    getAppDb(),
    buildCompaniesService(),
    {} as OpportunitiesService,
    buildPeopleService(),
    { recordUndoLog: async () => undefined } as unknown as AiRunsService,
  );
}

function buildEconomicGroupsService(): EconomicGroupsService {
  return new EconomicGroupsService(
    getAppDb(),
    buildCompaniesService(),
    buildPeopleService(),
    {} as OpportunitiesService,
    {} as ActivitiesService,
    {} as DocumentsService,
    {} as UsersTeamsService,
  );
}

describe("D-ARQUIVAR — U-CRMB-04 (CMCRM-059)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("arquivar empresa: some da lista default e aparece com includeArchived", async () => {
    const org = await createSyntheticOrg("qa-f3-archive-list");
    try {
      const companies = buildCompaniesService();
      const companyId = await createSyntheticCompany(org, "Empresa Arquivável");

      await companies.update(tenantOf(org), companyId, { archived: true } as never);

      const defaultList = await companies.list(tenantOf(org));
      expect(defaultList.some((c) => c.id === companyId)).toBe(false);

      const withArchived = await companies.list(tenantOf(org), undefined, {
        includeArchived: true,
      });
      expect(withArchived.some((c) => c.id === companyId)).toBe(true);

      // findById nunca filtra arquivado (mesmo padrão de ai_knowledge_entries).
      const detail = await companies.findById(tenantOf(org), companyId);
      expect(detail.id).toBe(companyId);
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("arquivar empresa com oportunidade ABERTA é recusado — 409 com a lista de vínculos", async () => {
    const org = await createSyntheticOrg("qa-f3-archive-409-opp");
    try {
      const companies = buildCompaniesService();
      const companyId = await createSyntheticCompany(org, "Empresa Com Oportunidade Aberta");
      const stage = await createSyntheticPipelineStage(org);
      const opportunityId = await createSyntheticOpportunity(
        org,
        companyId,
        stage,
        "Negócio Aberto",
      );

      let erro: unknown;
      try {
        await companies.update(tenantOf(org), companyId, { archived: true } as never);
      } catch (e) {
        erro = e;
      }

      expect(erro).toBeInstanceOf(ConflictException);
      const body = (erro as ConflictException).getResponse() as {
        message: string;
        openOpportunities: Array<{ id: string }>;
      };
      expect(body.message).toContain("oportunidade aberta");
      expect(body.openOpportunities.map((o) => o.id)).toContain(opportunityId);

      // Confirma que NÃO arquivou (recusa não deixa estado parcial).
      const row = await getMigratorDb()
        .selectFrom("companies")
        .select(["archived_at as archivedAt"])
        .where("id", "=", companyId)
        .executeTakeFirstOrThrow();
      expect(row.archivedAt).toBeNull();
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("criar tarefa para pessoa arquivada — 400 em pt-BR", async () => {
    const org = await createSyntheticOrg("qa-f3-archive-400-task");
    try {
      const people = buildPeopleService();
      const tasks = buildTasksService();
      const actor = await createSyntheticUser(org, "autor@qa-f3.test", "org_admin");
      const personId = await createSyntheticPerson(org, "Pessoa Arquivada");

      await people.update(tenantOf(org), personId, { archived: true } as never);

      let erro: unknown;
      try {
        await tasks.create(tenantOf(org, actor), actor.email, {
          title: "Follow-up",
          personId,
        } as never);
      } catch (e) {
        erro = e;
      }

      expect(erro).toBeInstanceOf(BadRequestException);
      const body = (erro as BadRequestException).getResponse() as { message: string };
      expect(body.message).toContain("arquivad");
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("desarquivar com usuário não org_admin — 403; org_admin consegue", async () => {
    const org = await createSyntheticOrg("qa-f3-archive-403-unarchive");
    try {
      const companies = buildCompaniesService();
      const companyId = await createSyntheticCompany(org, "Empresa Para Desarquivar");
      await companies.update(tenantOf(org), companyId, { archived: true } as never);

      const membro = await createSyntheticUser(org, "membro@qa-f3.test", "member");
      // CRM-B: o membro (executivo) só edita conta que é dele — assim o 403 do desarquivamento é
      // o que a regra testa, e não o 404 do escopo.
      await getMigratorDb()
        .updateTable("companies")
        .set({ owner_user_id: membro.id })
        .where("id", "=", companyId)
        .execute();
      let erro: unknown;
      try {
        await companies.update(
          tenantOf(org),
          companyId,
          { archived: false } as never,
          membro.email,
        );
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(ForbiddenException);

      // Continua arquivada após a tentativa recusada.
      const aindaArquivada = await getMigratorDb()
        .selectFrom("companies")
        .select(["archived_at as archivedAt"])
        .where("id", "=", companyId)
        .executeTakeFirstOrThrow();
      expect(aindaArquivada.archivedAt).not.toBeNull();

      const admin = await createSyntheticUser(org, "admin@qa-f3.test", "org_admin");
      await companies.update(tenantOf(org), companyId, { archived: false } as never, admin.email);
      const desarquivada = await getMigratorDb()
        .selectFrom("companies")
        .select(["archived_at as archivedAt"])
        .where("id", "=", companyId)
        .executeTakeFirstOrThrow();
      expect(desarquivada.archivedAt).toBeNull();
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("arquivar grava audit_log — inclusive economic_groups", async () => {
    const org = await createSyntheticOrg("qa-f3-archive-audit-log");
    try {
      const companies = buildCompaniesService();
      const companyId = await createSyntheticCompany(org, "Empresa Auditada");
      await companies.update(tenantOf(org), companyId, { archived: true } as never);

      const companyAudit = await getMigratorDb()
        .selectFrom("audit_log")
        .select(["action", "changes"])
        .where("entity_table", "=", "companies")
        .where("entity_id", "=", companyId)
        .orderBy("created_at", "desc")
        .limit(1)
        .executeTakeFirst();
      expect(companyAudit?.action).toBe("update");
      const companyChanges = companyAudit?.changes as { new: { archived_at: string | null } };
      expect(companyChanges.new.archived_at).not.toBeNull();

      // economic_groups — trigger já existia desde a migration 0016 (achado da divergência
      // com a causa mapeada, registrado em docs/05-DECISOES.md); confirma que arquivar grupo
      // também deixa rastro, sem depender de migration nova.
      const groups = buildEconomicGroupsService();
      const groupRow = await getMigratorDb()
        .insertInto("economic_groups")
        .values({ organization_id: org.id, name: "Grupo Auditado" })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      await groups.update(tenantOf(org), groupRow.id, { archived: true } as never);

      const groupAudit = await getMigratorDb()
        .selectFrom("audit_log")
        .select(["action", "changes"])
        .where("entity_table", "=", "economic_groups")
        .where("entity_id", "=", groupRow.id)
        .orderBy("created_at", "desc")
        .limit(1)
        .executeTakeFirst();
      expect(groupAudit?.action).toBe("update");
      const groupChanges = groupAudit?.changes as { new: { archived_at: string | null } };
      expect(groupChanges.new.archived_at).not.toBeNull();
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });
});
