import { ConflictException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import type { CreateCompanyDto } from "../../src/modules/companies/dto/create-company.dto.js";
import type { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import type { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import { CustomFieldValuesService } from "../../src/modules/custom-fields/custom-field-values.service.js";
import type { LeadsService } from "../../src/modules/leads/leads.service.js";
import type { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import type { HealthSeriesService } from "../../src/modules/shared/health-series.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * U-CRMA-21 (QA F2, 08/11/2026, CMCRM-023): `CompaniesService.create` nunca consultava
 * duplicidade por `tax_id` normalizado — a mesma empresa (mesmo CNPJ, só formatado diferente)
 * nascia de novo, sem aviso nenhum. A tela Duplicatas (`DedupService.companyDedupCandidates`)
 * até encontrava o par depois, mas só numa visita separada à aba, nunca no momento da criação.
 *
 * `cnpjEnrichment` stub (sem rede): o que esta prova precisa é do PRÉ-CHECK no banco, não do
 * enriquecimento externo — `tryEnrich` retorna `null`, exatamente o "melhor esforço" real
 * quando a BrasilAPI não responde (ver comentário de `create`).
 */
describe("CompaniesService.create recusa CNPJ duplicado (U-CRMA-21/CMCRM-023)", () => {
  let org: SyntheticOrg;
  let service: CompaniesService;

  beforeAll(async () => {
    org = await createSyntheticOrg("qa-f2-cnpj-duplicado");
    service = new CompaniesService(
      getAppDb(),
      { tryEnrich: async () => null } as unknown as CnpjEnrichmentService,
      {} as AccountIntelligenceService,
      { enrichAutomatically: async () => null } as unknown as EnrichmentService,
      {} as HealthSeriesService,
      new CustomFieldValuesService(getAppDb(), {} as OpportunitiesService, {} as LeadsService),
    );
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("devolve 409 com o id da empresa existente quando o CNPJ já está cadastrado (mesmo formatado diferente)", async () => {
    const existenteId = await createSyntheticCompany(org, "Empresa Original", {
      taxId: "11.222.333/0001-81",
    });

    // O 409 só leva nome e id a quem lê a empresa: aqui, a administradora.
    const admin = await createSyntheticUser(org, `adm-${org.id}@teste.com`, "org_admin");

    let erro: unknown;
    try {
      await service.create(tenantOf(org), admin.email, {
        name: "Empresa Duplicada",
        // Mesmo CNPJ, só sem máscara — o pré-check normaliza os dois lados.
        taxId: "11222333000181",
      } as CreateCompanyDto);
    } catch (e) {
      erro = e;
    }

    expect(erro).toBeInstanceOf(ConflictException);
    const body = (erro as ConflictException).getResponse() as {
      message: string;
      existingCompanyId: string;
    };
    expect(body.message).toContain("já existe uma empresa com este CNPJ");
    expect(body.existingCompanyId).toBe(existenteId);
  });

  it("CNPJ diferente continua criando normalmente (não bloqueia o caminho feliz)", async () => {
    const created = await service.create(tenantOf(org), "viewer@teste.com", {
      name: "Empresa Sem Conflito",
      taxId: "11.444.777/0001-61",
    } as CreateCompanyDto);

    expect(created.name).toBe("Empresa Sem Conflito");
  });
});
