import {
  registerDecorator,
  ValidatorConstraint,
  type ValidationOptions,
  type ValidatorConstraintInterface,
} from "class-validator";
import { DIMENSIONS, isCustomFieldReportDimension } from "../report-metrics.js";

@ValidatorConstraint({ name: "isReportDimension", async: false })
class IsReportDimensionConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === undefined || value === null) return true;
    if (typeof value !== "string") return false;
    return (DIMENSIONS as readonly string[]).includes(value) || isCustomFieldReportDimension(value);
  }

  defaultMessage(): string {
    return `dimension deve ser uma das dimensões nativas (${DIMENSIONS.join(", ")}) ou 'custom:<uuid>'`;
  }
}

/**
 * U-CRMB-22 FECHO (CMCRM-050, agregação de relatório por campo personalizado, dono
 * 09/11/2026, QA F3 sessão final). Substitui `@IsIn(DIMENSIONS)` — a lista fechada não aceita
 * o formato `custom:<field_definition_id>` (`report-metrics.ts`). Só a FORMA do valor é
 * validada aqui (string da lista OU do padrão `custom:<uuid>`) — se o id realmente existe,
 * pertence a esta organização e está ativo é checagem de banco, feita depois, em
 * `ReportDefinitionsService.validate()`/`AnalyticsService.distributionByCustomField` (nunca
 * neste decorator, que não tem acesso a `trx`/tenant).
 */
export function IsReportDimension(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: "isReportDimension",
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: IsReportDimensionConstraint,
    });
  };
}
