import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { CreateOpportunityDto } from "./create-opportunity.dto.js";

export class UpdateOpportunityDto extends PartialType(CreateOpportunityDto) {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  override name?: string;

  @ApiProperty({ required: false, description: "Preenchido ao mover para 'perdidas' pela UI" })
  @IsOptional()
  @IsString()
  outcomeReason?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  latestProposalSummary?: string;
}
