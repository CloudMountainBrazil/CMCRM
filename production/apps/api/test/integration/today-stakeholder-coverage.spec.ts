import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { TodayModule } from "../../src/modules/today/today.module.js";
import { TodayService } from "../../src/modules/today/today.service.js";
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
  linkSyntheticCompanyPerson,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * CMCRM-046 (QA E2E 08/11/2026): o KPI "Cobertura de stakeholders" de Meu Dia lia só
 * `people.decision_role` por EMPRESA (`PeopleService.listCompanyIdsWithDecisionMaker`) —
 * confirmar um decisor na aba Stakeholders DESTA oportunidade (`opportunity_stakeholders`,
 * que é um registro por OPORTUNIDADE, não por empresa) nunca alimentava esse campo. Resultado
 * medido: "0 de 5" com decisor real confirmado na própria oportunidade. Conserto:
 * `StakeholdersService.listOpportunityIdsWithConfirmedDecisionMaker()` passa a ser o sinal
 * PRINCIPAL (por oportunidade); `people.decision_role` continua de fallback (por empresa),
 * para quem nunca abriu a aba Stakeholders mas já tinha decisor cadastrado na empresa.
 */
describe("TodayService.getMetrics() — cobertura de stakeholders (CMCRM-046)", () => {
  let app: NestFastifyApplication;
  let service: TodayService;
  let stakeholders: StakeholdersService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        TodayModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(TodayService);
    stakeholders = app.get(StakeholdersService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await closeTestDbConnections();
  });

  it("decisor confirmado NA OPORTUNIDADE conta, mesmo sem people.decision_role na empresa", async () => {
    const org = await createSyntheticOrg("cobertura-stakeholder-046");
    const admin = await createSyntheticUser(org, "admin-046@teste.cmcrm", "org_admin");
    const stage = await createSyntheticPipelineStage(org);

    const empresaSemDecisorCadastrado = await createSyntheticCompany(
      org,
      "Empresa sem decisor cadastrado (046)",
    );
    const oportunidadeComDecisorConfirmado = await createSyntheticOpportunity(
      org,
      empresaSemDecisorCadastrado,
      stage,
      "Oportunidade com decisor confirmado na aba Stakeholders (046)",
    );
    const pessoaDecisora = await createSyntheticPerson(org, "Decisora 046", [], {});
    await linkSyntheticCompanyPerson(org, empresaSemDecisorCadastrado, pessoaDecisora);
    await stakeholders.confirm(
      tenantOf(org, admin),
      admin.email,
      oportunidadeComDecisorConfirmado,
      admin.id,
      { personId: pessoaDecisora, role: "decisor-economico" },
    );

    const empresaSemNenhumSinal = await createSyntheticCompany(org, "Empresa sem sinal (046)");
    await createSyntheticOpportunity(
      org,
      empresaSemNenhumSinal,
      stage,
      "Oportunidade sem decisor nenhum (046)",
    );

    const metrics = await service.getMetrics(tenantOf(org, admin), admin.email);
    expect(metrics.stakeholderCoverage).toEqual({ coveredCount: 1, totalCount: 2 });

    await deleteSyntheticOrg(org.id);
  });

  it("fallback: people.decision_role por empresa ainda conta quando ninguém confirmou stakeholder na oportunidade", async () => {
    const org = await createSyntheticOrg("cobertura-stakeholder-fallback-046");
    const admin = await createSyntheticUser(org, "admin-fallback-046@teste.cmcrm", "org_admin");
    const stage = await createSyntheticPipelineStage(org);

    const empresaComDecisorCadastradoNaEmpresa = await createSyntheticCompany(
      org,
      "Empresa com decisor cadastrado (046 fallback)",
    );
    const pessoaDecisora = await createSyntheticPerson(org, "Decisora cadastrada 046", [], {
      decisionRole: "decisor-tecnico",
    });
    await linkSyntheticCompanyPerson(org, empresaComDecisorCadastradoNaEmpresa, pessoaDecisora);
    await createSyntheticOpportunity(
      org,
      empresaComDecisorCadastradoNaEmpresa,
      stage,
      "Oportunidade sem stakeholder confirmado, mas empresa tem decisor (046 fallback)",
    );

    const metrics = await service.getMetrics(tenantOf(org, admin), admin.email);
    expect(metrics.stakeholderCoverage).toEqual({ coveredCount: 1, totalCount: 1 });

    await deleteSyntheticOrg(org.id);
  });

  it("stakeholder confirmado com papel que NÃO é decisor (ex. comprador) não conta para a cobertura", async () => {
    const org = await createSyntheticOrg("cobertura-stakeholder-nao-decisor-046");
    const admin = await createSyntheticUser(org, "admin-nao-decisor-046@teste.cmcrm", "org_admin");
    const stage = await createSyntheticPipelineStage(org);

    const empresa = await createSyntheticCompany(org, "Empresa stakeholder não-decisor (046)");
    const oportunidade = await createSyntheticOpportunity(
      org,
      empresa,
      stage,
      "Oportunidade com stakeholder comprador, não decisor (046)",
    );
    const pessoaCompradora = await createSyntheticPerson(org, "Compradora 046", [], {});
    await linkSyntheticCompanyPerson(org, empresa, pessoaCompradora);
    await stakeholders.confirm(tenantOf(org, admin), admin.email, oportunidade, admin.id, {
      personId: pessoaCompradora,
      role: "comprador",
    });

    const metrics = await service.getMetrics(tenantOf(org, admin), admin.email);
    expect(metrics.stakeholderCoverage).toEqual({ coveredCount: 0, totalCount: 1 });

    await deleteSyntheticOrg(org.id);
  });
});
