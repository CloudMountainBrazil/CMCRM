import { ApiProperty } from "@nestjs/swagger";
import { IsArray, IsIn, IsISO8601, IsOptional, IsString, IsUUID, MinLength } from "class-validator";

export const COMPANY_TYPES = [
  "prospect",
  "cliente",
  "parceiro",
  "distribuidor",
  "integrador",
  "fornecedor",
  "concorrente",
  "orgao-publico",
  "inativa",
] as const;

export const COMPANY_POTENTIALS = ["alto", "medio", "baixo"] as const;

export class CreateCompanyDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  legalName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  taxId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  domain?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  sector?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  segment?: string;

  @ApiProperty({ required: false, enum: COMPANY_TYPES })
  @IsOptional()
  @IsIn(COMPANY_TYPES)
  type?: (typeof COMPANY_TYPES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  ownerUserId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  relationshipStatus?: string;

  @ApiProperty({ required: false, enum: COMPANY_POTENTIALS })
  @IsOptional()
  @IsIn(COMPANY_POTENTIALS)
  potential?: (typeof COMPANY_POTENTIALS)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  lastInteractionAt?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  lastInteractionSummary?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  nextAction?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  origin?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}
