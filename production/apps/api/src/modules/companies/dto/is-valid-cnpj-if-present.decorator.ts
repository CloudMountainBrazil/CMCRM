import {
  registerDecorator,
  ValidatorConstraint,
  type ValidationOptions,
  type ValidatorConstraintInterface,
} from "class-validator";
import { isValidCnpj } from "../../cnpj-enrichment/cnpj.util.js";

@ValidatorConstraint({ name: "isValidCnpjIfPresent", async: false })
class IsValidCnpjIfPresentConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === undefined || value === null) return true;
    // Vazio (ou só espaços) é "apagar o CNPJ" — o serviço grava `null` (CRM-CNPJ).
    return typeof value === "string" && (value.trim() === "" || isValidCnpj(value));
  }

  defaultMessage(): string {
    return "o CNPJ informado é inválido (dígito verificador não confere)";
  }
}

/**
 * CMCRM-022 (QA E2E 08/11/2026) + decisão do dono D-CNPJ-LEGADO (08/11/2026): "validar o CNPJ
 * SÓ na entrada (criar ou alterar o campo). Cadastro antigo com CNPJ inválido continua
 * editável e aparece com aviso." `@IsOptional()`, já presente em `taxId` tanto em
 * `CreateCompanyDto` quanto (via `PartialType`) em `UpdateCompanyDto`, pula esta validação
 * quando o campo está AUSENTE do corpo da requisição -- editar qualquer outro campo de uma
 * empresa com CNPJ legado inválido nunca passa por aqui, só editar o próprio `taxId` passa.
 * Reaproveita `isValidCnpj` (módulo 11 real, `cnpj-enrichment/cnpj.util.ts`) -- mesma função
 * que `economic-link.ts`/`findCnpjCandidateInText` já usam, nunca uma segunda implementação.
 */
export function IsValidCnpjIfPresent(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: "isValidCnpjIfPresent",
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: IsValidCnpjIfPresentConstraint,
    });
  };
}
