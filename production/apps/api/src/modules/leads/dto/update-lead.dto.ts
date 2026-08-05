import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsIn, IsOptional } from "class-validator";
import { CreateLeadDto, LEAD_STATUSES } from "./create-lead.dto.js";

export class UpdateLeadDto extends PartialType(CreateLeadDto) {
  @ApiProperty({ required: false, enum: LEAD_STATUSES })
  @IsOptional()
  @IsIn(LEAD_STATUSES)
  status?: (typeof LEAD_STATUSES)[number];
}
