import { ApiProperty } from "@nestjs/swagger";
import { Allow } from "class-validator";
import type { CustomFieldScalarValue } from "../custom-fields.constants.js";

/**
 * Sem decorator de tipo estrito de propósito: o formato aceito depende do `field_type` da
 * definição (string para text/select, número para number, "YYYY-MM-DD" para date, booleano
 * para boolean) — a coerção e a validação por tipo são de `CustomFieldValuesService.setValue`,
 * que é quem conhece a definição. `null` limpa o valor (remove a linha).
 */
export class SetCustomFieldValueDto {
  @ApiProperty({
    description:
      "Valor conforme o tipo do campo: texto, número, booleano, data ISO (YYYY-MM-DD) ou label da opção (fieldType='select'). null limpa o valor.",
  })
  @Allow()
  value!: CustomFieldScalarValue;
}
