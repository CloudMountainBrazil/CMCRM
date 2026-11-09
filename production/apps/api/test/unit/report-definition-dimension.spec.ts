import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it } from "vitest";
import { CreateReportDefinitionDto } from "../../src/modules/report-definitions/dto/create-report-definition.dto.js";

/**
 * Ressalva da revisão de segurança sobre U-CRMB-22 onda 2 (U-CRMB-22-RESSALVAS-MOTOR, dono
 * 09/11/2026), item (b): a dimensão `custom:<field_definition_id>` (`report-metrics.ts`,
 * `isValidCustomFieldDimensionId`) nunca tinha sido ligada ao caminho real de
 * `ReportDefinitionsService`/`AnalyticsService`.
 *
 * **U-CRMB-22 FECHO (QA F3 sessão final, 09/11/2026)**: ligada. `CreateReportDefinitionDto`
 * passou a aceitar o formato `custom:<uuid>` (`IsReportDimension`, substitui `@IsIn
 * (DIMENSIONS)`) — este teste agora prova a FORMA aceita no DTO (string da lista nativa OU
 * `custom:<uuid>`), não mais que o caminho está fechado. A existência real do id (pertence a
 * esta organização, é do `entityType` certo, está ativo) é responsabilidade de
 * `AnalyticsService.distributionByCustomField`/`CustomFieldValuesService.
 * loadActiveValueLabelsForEntities`, provada em
 * `test/integration/report-custom-field-dimension.spec.ts` (recusa 400 para id de outra
 * organização) — este teste unitário não teria como provar aquilo (não tem banco).
 */
describe("CreateReportDefinitionDto.dimension — aceita nativa OU custom:<uuid> (U-CRMB-22 FECHO)", () => {
  it.each([
    ["estagio", true],
    ["origem", true],
    ["equipe", true],
    ["vendedor", true],
    ["geral", true],
    ["mensal", true],
    ["custom:11111111-1111-1111-1111-111111111111", true],
    ["custom:00000000-0000-0000-0000-000000000000", true],
    ["custom:nao-e-um-uuid", false],
    ["outra-qualquer", false],
  ])("dimension=%j é aceito=%s", async (dimension, esperado) => {
    const dto = plainToInstance(CreateReportDefinitionDto, {
      name: "Relatorio teste",
      metric: "pipeline_value",
      chartType: "tabela",
      dimension,
    });
    const errors = await validate(dto);
    const temErroDeDimensao = errors.some((e) => e.property === "dimension");
    expect(!temErroDeDimensao).toBe(esperado);
  });
});
