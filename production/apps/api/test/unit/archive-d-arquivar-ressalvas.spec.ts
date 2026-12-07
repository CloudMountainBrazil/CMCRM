import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { afterAll, describe, expect, it } from "vitest";
import { ApprovalTiersService } from "../../src/modules/permissions/approval-tiers.service.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import type { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import type { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import type { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import type { HealthSeriesService } from "../../src/modules/shared/health-series.service.js";
import { ConfigService } from "@nestjs/config";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { ProductsService } from "../../src/modules/products/products.service.js";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";
import { StakeholdersService } from "../../src/modules/stakeholders/stakeholders.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  linkSyntheticCompanyPerson,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * D-ARQUIVAR (decisão do dono, 09/11/2026, QA F3 CMCRM, unidade U-CRMB-04-RESSALVAS) —
 * ressalvas da revisão de segurança independente sobre 324b9377. Prova de integração contra
 * o Postgres de teste REAL desta worktree, nunca mock de banco.
 */
const presalesMudo = { avisarMudancaDaOportunidade: async () => undefined } as never;

function buildOpportunitiesService() {
  const db = getAppDb();
  return new OpportunitiesService(db, null as never, presalesMudo);
}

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

function buildProposalsService(opportunities: OpportunitiesService): ProposalsService {
  const db = getAppDb();
  return new ProposalsService(
    db,
    opportunities,
    new ProductsService(db),
    new ApprovalTiersService(db),
  );
}

describe("D-ARQUIVAR — U-CRMB-04-RESSALVAS", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  // Ressalva (1): `existing.archivedAt` do `update()` de proposta precisa vir do select —
  // sem o campo, a checagem de org_admin para desarquivar é pulada e qualquer editor desarquiva.
  it("desarquivar proposta com usuário não org_admin é recusado — 403; org_admin consegue", async () => {
    const org = await createSyntheticOrg("qa-f3-ressalvas-proposal-unarchive");
    try {
      const opportunities = buildOpportunitiesService();
      const proposals = buildProposalsService(opportunities);
      const companyId = await createSyntheticCompany(org, "Empresa Proposta Ressalva");
      const stage = await createSyntheticPipelineStage(org);
      const opportunityId = await createSyntheticOpportunity(
        org,
        companyId,
        stage,
        "Negócio Proposta Ressalva",
      );
      const proposal = await createSyntheticProposal(org, opportunityId, [
        { description: "Item", unitPrice: 100, discountPercent: 0 },
      ]);
      const admin = await createSyntheticUser(org, "admin@qa-f3.test", "org_admin");

      await proposals.update(tenantOf(org), admin.email, proposal.id, {
        archived: true,
      } as never);

      const membro = await createSyntheticUser(org, "membro@qa-f3.test", "member");
      // CRM-B: o membro (executivo) só enxerga o que é dele — a oportunidade é dele, para o 403 do
      // desarquivamento (e não o 404 do escopo) ser o que a regra testa.
      await getMigratorDb()
        .updateTable("opportunities")
        .set({ owner_user_id: membro.id })
        .where("id", "=", opportunityId)
        .execute();
      let erro: unknown;
      try {
        await proposals.update(tenantOf(org), membro.email, proposal.id, {
          archived: false,
        } as never);
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(ForbiddenException);

      const aindaArquivada = await getMigratorDb()
        .selectFrom("proposals")
        .select(["archived_at as archivedAt"])
        .where("id", "=", proposal.id)
        .executeTakeFirstOrThrow();
      expect(aindaArquivada.archivedAt).not.toBeNull();

      await proposals.update(tenantOf(org), admin.email, proposal.id, {
        archived: false,
      } as never);
      const desarquivada = await getMigratorDb()
        .selectFrom("proposals")
        .select(["archived_at as archivedAt"])
        .where("id", "=", proposal.id)
        .executeTakeFirstOrThrow();
      expect(desarquivada.archivedAt).toBeNull();
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  // Ressalva (5): criar oportunidade em empresa arquivada é recusado, 400 em pt-BR.
  it("criar oportunidade em empresa arquivada — 400 em pt-BR", async () => {
    const org = await createSyntheticOrg("qa-f3-ressalvas-opp-create-archived");
    try {
      const companies = buildCompaniesService();
      const opportunities = buildOpportunitiesService();
      const admin = await createSyntheticUser(org, "admin@qa-f3.test", "org_admin");
      const companyId = await createSyntheticCompany(org, "Empresa Arquivada Para Oportunidade");
      await companies.update(tenantOf(org), companyId, { archived: true } as never);

      let erro: unknown;
      try {
        await opportunities.create(tenantOf(org), admin.email, {
          name: "Negócio Novo",
          companyId,
          value: 1000,
        } as never);
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(BadRequestException);
      const body = (erro as BadRequestException).getResponse() as { message: string };
      expect(body.message).toContain("arquivada");
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  // Ressalva (5): converter lead para empresa arquivada é recusado — a conversão delega a
  // `OpportunitiesService.create()`, então a mesma recusa vale aqui sem lógica duplicada.
  it("converter lead para empresa arquivada — 400 em pt-BR", async () => {
    const org = await createSyntheticOrg("qa-f3-ressalvas-lead-convert-archived");
    try {
      const companies = buildCompaniesService();
      const opportunities = buildOpportunitiesService();
      const leads = new LeadsService(getAppDb(), opportunities, {} as ConfigService);
      const admin = await createSyntheticUser(org, "admin@qa-f3.test", "org_admin");
      const companyId = await createSyntheticCompany(org, "Empresa Arquivada Para Lead");
      await companies.update(tenantOf(org), companyId, { archived: true } as never);

      const lead = await getMigratorDb()
        .insertInto("leads")
        .values({ organization_id: org.id, contact_name: "Lead Teste Ressalva" })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      let erro: unknown;
      try {
        await leads.convert(tenantOf(org, admin), admin.email, lead.id, {
          opportunityName: "Negócio Convertido",
          companyId,
          value: 500,
        } as never);
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(BadRequestException);
      const body = (erro as BadRequestException).getResponse() as { message: string };
      expect(body.message).toContain("arquivada");

      const aindaNovo = await getMigratorDb()
        .selectFrom("leads")
        .select(["status"])
        .where("id", "=", lead.id)
        .executeTakeFirstOrThrow();
      expect(aindaNovo.status).toBe("novo");
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  // Ressalva (5): vínculo company_people novo com empresa OU pessoa arquivada é recusado.
  it("vincular pessoa a empresa arquivada (ou pessoa arquivada a empresa) — 400 em pt-BR", async () => {
    const org = await createSyntheticOrg("qa-f3-ressalvas-link-archived");
    try {
      const companies = buildCompaniesService();
      const people = buildPeopleService();

      const companyArquivada = await createSyntheticCompany(org, "Empresa Arquivada Vínculo");
      await companies.update(tenantOf(org), companyArquivada, { archived: true } as never);
      const pessoaAtiva = await createSyntheticPerson(org, "Pessoa Ativa Vínculo");

      let erroEmpresa: unknown;
      try {
        await people.linkCompany(tenantOf(org), pessoaAtiva, {
          companyId: companyArquivada,
        } as never);
      } catch (e) {
        erroEmpresa = e;
      }
      expect(erroEmpresa).toBeInstanceOf(BadRequestException);
      expect((erroEmpresa as BadRequestException).message).toContain("arquivad");

      const companyAtiva = await createSyntheticCompany(org, "Empresa Ativa Vínculo");
      const pessoaArquivada = await createSyntheticPerson(org, "Pessoa Arquivada Vínculo");
      await people.update(tenantOf(org), pessoaArquivada, { archived: true } as never);

      let erroPessoa: unknown;
      try {
        await people.linkCompany(tenantOf(org), pessoaArquivada, {
          companyId: companyAtiva,
        } as never);
      } catch (e) {
        erroPessoa = e;
      }
      expect(erroPessoa).toBeInstanceOf(BadRequestException);
      expect((erroPessoa as BadRequestException).message).toContain("arquivad");
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  // Ressalva (5): confirmar pessoa arquivada como stakeholder de oportunidade é recusado.
  it("confirmar pessoa arquivada como stakeholder — 400 em pt-BR", async () => {
    const org = await createSyntheticOrg("qa-f3-ressalvas-stakeholder-archived");
    try {
      const opportunities = buildOpportunitiesService();
      const people = buildPeopleService();
      const stakeholders = new StakeholdersService(getAppDb(), opportunities);
      const admin = await createSyntheticUser(org, "admin@qa-f3.test", "org_admin");

      const companyId = await createSyntheticCompany(org, "Empresa Stakeholder Ressalva");
      const stage = await createSyntheticPipelineStage(org);
      const opportunityId = await createSyntheticOpportunity(
        org,
        companyId,
        stage,
        "Negócio Stakeholder Ressalva",
      );
      const personId = await createSyntheticPerson(org, "Pessoa Stakeholder Arquivada");
      await linkSyntheticCompanyPerson(org, companyId, personId);
      await people.update(tenantOf(org), personId, { archived: true } as never);

      let erro: unknown;
      try {
        await stakeholders.confirm(tenantOf(org, admin), admin.email, opportunityId, admin.id, {
          personId,
        } as never);
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(BadRequestException);
      expect((erro as BadRequestException).message).toContain("arquivad");
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  // Ressalva (4): arquivar empresa e criar oportunidade na mesma empresa, ao mesmo tempo,
  // nunca podem as duas vencer — ou a empresa fica arquivada (oportunidade recusada), ou a
  // oportunidade é criada (arquivamento recusado por oportunidade aberta). O `.forUpdate()`
  // em `CompaniesService.update`/`OpportunitiesService.assertCompanyInOrg` é o que serializa
  // as duas transações; sem ele, MVCC deixa as duas lerem "nenhum impedimento" e confirmarem,
  // produzindo empresa arquivada com oportunidade aberta — o estado que D-ARQUIVAR proíbe.
  it("arquivar empresa concorrente com criar oportunidade nunca deixa empresa arquivada com oportunidade aberta", async () => {
    const org = await createSyntheticOrg("qa-f3-ressalvas-race-archive-create");
    try {
      const companies = buildCompaniesService();
      const opportunities = buildOpportunitiesService();
      const admin = await createSyntheticUser(org, "admin@qa-f3.test", "org_admin");
      const companyId = await createSyntheticCompany(org, "Empresa Corrida Arquivar/Criar");

      const resultados = await Promise.allSettled([
        companies.update(tenantOf(org), companyId, { archived: true } as never),
        opportunities.create(tenantOf(org), admin.email, {
          name: "Negócio Da Corrida",
          companyId,
          value: 1000,
        } as never),
      ]);

      const empresa = await getMigratorDb()
        .selectFrom("companies")
        .select(["archived_at as archivedAt"])
        .where("id", "=", companyId)
        .executeTakeFirstOrThrow();
      const oportunidadesAbertas = await getMigratorDb()
        .selectFrom("opportunities")
        .select(["id"])
        .where("company_id", "=", companyId)
        .where("status", "=", "aberta")
        .where("deleted_at", "is", null)
        .execute();

      // Invariante de D-ARQUIVAR: nunca empresa arquivada com oportunidade aberta dela.
      const empresaArquivada = empresa.archivedAt !== null;
      const temOportunidadeAberta = oportunidadesAbertas.length > 0;
      expect(empresaArquivada && temOportunidadeAberta).toBe(false);

      // Exatamente uma das duas operações concorrentes deveria ter vencido (a outra recusada
      // pela regra de negócio, não por erro infraestrutural/timeout).
      const sucessos = resultados.filter((r) => r.status === "fulfilled").length;
      expect(sucessos).toBe(1);
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  // U-CRMB-04-RESSALVA-UPDATE (QA F3, 09/11/2026): `update()` só valida a empresa quando o
  // vínculo MUDA — editar outro campo de uma oportunidade cuja empresa foi arquivada DEPOIS
  // não é "referência nova a arquivado" e não pode ser recusado; reatribuir para uma empresa
  // arquivada continua recusado.
  it("editar oportunidade de empresa arquivada depois — 200; trocar para empresa arquivada — 400", async () => {
    const org = await createSyntheticOrg("qa-f3-ressalva-update-opp-archived-company");
    try {
      const companies = buildCompaniesService();
      const opportunities = buildOpportunitiesService();
      const admin = await createSyntheticUser(org, "admin@qa-f3.test", "org_admin");
      const companyId = await createSyntheticCompany(
        org,
        "Empresa Arquivada Depois Da Oportunidade",
      );
      const outraCompanyId = await createSyntheticCompany(org, "Outra Empresa Arquivada");
      const stage = await createSyntheticPipelineStage(org);
      const opportunityId = await createSyntheticOpportunity(
        org,
        companyId,
        stage,
        "Negócio Da Empresa Que Vai Arquivar",
      );

      // Empresa só arquiva sem oportunidade aberta (ressalva à parte, já coberta acima) —
      // fecha a oportunidade ANTES de arquivar, para isolar só a ressalva desta unidade.
      await getMigratorDb()
        .updateTable("opportunities")
        .set({ status: "ganha" })
        .where("id", "=", opportunityId)
        .execute();

      await companies.update(tenantOf(org), companyId, { archived: true } as never);
      await companies.update(tenantOf(org), outraCompanyId, { archived: true } as never);

      const editada = await opportunities.update(tenantOf(org), admin.email, opportunityId, {
        name: "Negócio Da Empresa Que Vai Arquivar (renomeado)",
      } as never);
      expect(editada.name).toBe("Negócio Da Empresa Que Vai Arquivar (renomeado)");

      let erro: unknown;
      try {
        await opportunities.update(tenantOf(org), admin.email, opportunityId, {
          companyId: outraCompanyId,
        } as never);
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(BadRequestException);
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });
});
