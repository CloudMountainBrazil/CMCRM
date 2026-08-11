import {
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from "class-validator";

const SCOPE_TYPES = ["corporativa", "empresa", "oportunidade", "lead", "pessoal"] as const;

export class CreateMemoryEntryDto {
  @IsIn(SCOPE_TYPES)
  scopeType!: (typeof SCOPE_TYPES)[number];

  @IsUUID()
  @IsOptional()
  scopeId?: string;

  @IsString()
  @IsNotEmpty()
  content!: string;

  @IsString()
  @IsNotEmpty()
  source!: string;

  @IsString()
  @IsOptional()
  evidence?: string;

  @IsNumber()
  @Min(0)
  @Max(1)
  @IsOptional()
  confidence?: number;

  @IsString()
  @IsOptional()
  validUntil?: string;

  @IsUUID()
  @IsOptional()
  supersedesId?: string;
}
