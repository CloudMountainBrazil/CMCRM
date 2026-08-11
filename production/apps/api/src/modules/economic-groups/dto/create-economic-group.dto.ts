import { ApiProperty } from "@nestjs/swagger";
import {
  IsArray,
  IsIn,
  IsISO8601,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from "class-validator";

export const ECONOMIC_GROUP_POTENTIALS = ["alto", "medio", "baixo"] as const;

export class CreateEconomicGroupDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  controllingCompanyId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  sector?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  regions?: string[];

  @ApiProperty({
    required: false,
    description: "Receita estimada (numérica, string p/ evitar perda de precisão)",
  })
  @IsOptional()
  @IsNumberString()
  estimatedRevenue?: string;

  @ApiProperty({ required: false, enum: ECONOMIC_GROUP_POTENTIALS })
  @IsOptional()
  @IsIn(ECONOMIC_GROUP_POTENTIALS)
  potential?: (typeof ECONOMIC_GROUP_POTENTIALS)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  classification?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  responsibleUserId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  summary?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  risks?: string[];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  lastReviewedAt?: string;
}
