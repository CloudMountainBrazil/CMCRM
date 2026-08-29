import { PartialType, OmitType } from "@nestjs/swagger";
import { CreateCompanyProductDto } from "./create-company-product.dto.js";

/** Edição de um vínculo já existente — `productId` é imutável (remover e vincular outro produto). */
export class UpdateCompanyProductDto extends PartialType(
  OmitType(CreateCompanyProductDto, ["productId"] as const),
) {}
