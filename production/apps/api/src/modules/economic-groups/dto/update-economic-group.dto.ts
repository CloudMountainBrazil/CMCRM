import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsOptional, IsString, MinLength } from "class-validator";
import { CreateEconomicGroupDto } from "./create-economic-group.dto.js";

export class UpdateEconomicGroupDto extends PartialType(CreateEconomicGroupDto) {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  override name?: string;
}
