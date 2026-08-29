import { PartialType, OmitType } from "@nestjs/swagger";
import { CreateOpportunityProductDto } from "./create-opportunity-product.dto.js";

/** Edição de um vínculo já existente — `productId` é imutável (remover e vincular outro produto). */
export class UpdateOpportunityProductDto extends PartialType(
  OmitType(CreateOpportunityProductDto, ["productId"] as const),
) {}
