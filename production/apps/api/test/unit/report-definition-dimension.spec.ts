import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it } from "vitest";
import { CreateReportDefinitionDto } from "../../src/modules/report-definitions/dto/create-report-definition.dto.js";

/**
 * Ressalva da revisão de segurança sobre U-CRMB-22 onda 2 (U-CRMB-22-RESSALVAS-MOTOR, dono
 * 09/11/2026), item (b): a dimensão `custom:<field_definition_id>` (`report-metrics.ts`,
 * `isValidCustomFieldDimensionId`) nunca chegou a ser ligada ao caminho real de
 * `ReportDefinitionsService`/`AnalyticsService` — e `CreateReportDefinitionDto` é o ÚNICO DTO
 * do módulo (`create`/`preview`, não há endpoint de update), e não aceita o formato
 * `custom:<uuid>` (usa `@IsIn(DIMENSIONS)`, a lista FECHADA de dimensões nativas). Confirmado
 * aqui: o caminho continua FECHADO — nenhuma criação nem preview de relatório consegue
 * submeter `custom:<id>` (de qualquer organização, inclusive de outra) para o backend. Não há
 * o que "deixar fechado" além do que já está — nenhuma mudança de código necessária por este
 * item; este teste é a prova de que a lacuna da ressalva não existe no caminho real.
 */
describe("CreateReportDefinitionDto.dimension — dimensão custom:<id> nunca chega ao backend (U-CRMB-22-RESSALVAS-MOTOR)", () => {
  it.each([
    ["estagio", true],
    ["origem", true],
    ["equipe", true],
    ["vendedor", true],
    ["geral", true],
    ["mensal", true],
    ["custom:11111111-1111-1111-1111-111111111111", false],
    ["custom:00000000-0000-0000-0000-000000000000", false],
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
