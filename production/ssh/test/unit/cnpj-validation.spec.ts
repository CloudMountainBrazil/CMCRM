import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exceptionFactoryEmPortugues } from "../../src/common/validation-exception-factory.js";
import type { AccountIntelligenceService } from "../../src/modules/account-intelligence/account-intelligence.service.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { CreateCompanyDto } from "../../src/modules/companies/dto/create-company.dto.js";
import { UpdateCompanyDto } from "../../src/modules/companies/dto/update-company.dto.js";
import type { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { isValidCnpj } from "../../src/modules/cnpj-enrichment/cnpj.util.js";
import type { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import type { HealthSeriesService } from "../../src/modules/shared/health-series.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * CMCRM-022 (QA E2E 08/11/2026) + D-CNPJ-LEGADO (dono, 08/11/2026): "11.111.111/1111-11" era
 * aceito na criação de empresa — nenhum ponto do caminho validava o dígito verificador.
 */
describe("validação de CNPJ no cadastro de empresa (CMCRM-022/U-CRMA-20)", () => {
  describe("isValidCnpj — tabela (módulo 11, dígito verificador real)", () => {
    it.each([
      ["11.222.333/0001-81", true], // formatado, válido (par raiz+dígitos real)
      ["11222333000181", true], // só dígitos, válido
      ["11.111.111/1111-11", false], // sequência repetida — o achado original (CMCRM-022)
      ["11222333000180", false], // mesmo CNPJ válido com o último dígito trocado
      ["123", false], // tamanho errado
      ["", false], // vazio
      ["abcdefghijklmn", false], // nenhum dígito
    ])("isValidCnpj(%s) === %s", (valor, esperado) => {
      expect(isValidCnpj(valor)).toBe(esperado);
    });
  });

  describe("decorator @IsValidCnpjIfPresent nos DTOs de empresa", () => {
    it("CreateCompanyDto recusa CNPJ com dígito inválido, mensagem pt-BR via exceptionFactory", async () => {
      const dto = plainToInstance(CreateCompanyDto, {
        name: "Empresa de teste",
        taxId: "11.111.111/1111-11",
      });
      const erros = await validate(dto);
      expect(erros.some((e) => e.property === "taxId")).toBe(true);

      const excecao = exceptionFactoryEmPortugues(erros);
      const body = excecao.getResponse() as { message: string[] };
      expect(
        body.message.some(
          (m) => m.toLowerCase().includes("cnpj") && m.toLowerCase().includes("inválido"),
        ),
      ).toBe(true);
    });

    it("CreateCompanyDto aceita CNPJ válido, formatado ou só dígitos", async () => {
      for (const taxId of ["11.222.333/0001-81", "11222333000181"]) {
        const dto = plainToInstance(CreateCompanyDto, { name: "Empresa de teste", taxId });
        const erros = await validate(dto);
        expect(erros.filter((e) => e.property === "taxId")).toHaveLength(0);
      }
    });

    it("CreateCompanyDto sem taxId não dispara a validação (campo opcional)", async () => {
      const dto = plainToInstance(CreateCompanyDto, { name: "Empresa de teste" });
      const erros = await validate(dto);
      expect(erros.filter((e) => e.property === "taxId")).toHaveLength(0);
    });

    it("UpdateCompanyDto herda a mesma validação (PartialType) quando taxId É enviado", async () => {
      const dto = plainToInstance(UpdateCompanyDto, { taxId: "11.111.111/1111-11" });
      const erros = await validate(dto);
      expect(erros.some((e) => e.property === "taxId")).toBe(true);
    });

    it("UpdateCompanyDto não valida taxId quando o campo está AUSENTE do corpo (D-CNPJ-LEGADO)", async () => {
      const dto = plainToInstance(UpdateCompanyDto, { name: "Novo nome" });
      const erros = await validate(dto);
      expect(erros.filter((e) => e.property === "taxId")).toHaveLength(0);
    });
  });

  describe("cadastro legado com CNPJ inválido continua editável sem tocar no CNPJ (D-CNPJ-LEGADO)", () => {
    let org: SyntheticOrg;
    let service: CompaniesService;

    beforeAll(async () => {
      org = await createSyntheticOrg("qa-f1-cnpj-legado");
      service = new CompaniesService(
        getAppDb(),
        {} as CnpjEnrichmentService,
        {} as AccountIntelligenceService,
        {} as EnrichmentService,
        {} as HealthSeriesService,
      );
    });

    afterAll(async () => {
      await deleteSyntheticOrg(org.id);
      await closeTestDbConnections();
    });

    it("editar outro campo de uma empresa com CNPJ legado inválido não recusa nem toca no CNPJ", async () => {
      const companyId = await createSyntheticCompany(org, "Empresa Legada", {
        taxId: "11.111.111/1111-11",
      });

      const updated = await service.update(tenantOf(org), companyId, {
        name: "Empresa Legada (nome corrigido)",
      } as UpdateCompanyDto);

      expect(updated.name).toBe("Empresa Legada (nome corrigido)");
      expect(updated.taxId).toBe("11.111.111/1111-11");
    });
  });
});
