import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsInt, IsOptional, IsString, Max, Min, MinLength } from "class-validator";
import { STAGE_TYPES, type StageType } from "./stage-types.js";

export class CreateStageDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ enum: STAGE_TYPES, required: false, description: "Default 'aberta'" })
  @IsOptional()
  @IsIn(STAGE_TYPES)
  type?: StageType;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  entryCriteria?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  exitTrigger?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  suggestedProbability?: number;
}
