import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID } from "class-validator";

export const PROPOSAL_STATUSES = ["rascunho", "enviada", "aceita", "recusada"] as const;

/**
 * Diferente de `UpdateProductDto`/`UpdateOpportunityDto`, esta classe NÃO estende
 * `PartialType(CreateProposalDto)`: `opportunityId`/`items` não são editáveis depois de
 * criada (uma revisão de itens vira uma proposta nova, mesmo racional do campo `version` —
 * doc 10 §3 desta fase não pede edição de item, só criação + status real).
 */
export class UpdateProposalDto {
  @ApiProperty({ required: false, enum: PROPOSAL_STATUSES })
  @IsOptional()
  @IsIn(PROPOSAL_STATUSES)
  status?: (typeof PROPOSAL_STATUSES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  conditions?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  validUntil?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  responsibleUserId?: string;
}
