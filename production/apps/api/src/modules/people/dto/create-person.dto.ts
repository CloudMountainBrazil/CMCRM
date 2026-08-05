import { ApiProperty } from "@nestjs/swagger";
import { IsArray, IsIn, IsISO8601, IsOptional, IsString, IsUUID, MinLength } from "class-validator";

export const PERSON_INFLUENCES = ["alta", "media", "baixa"] as const;
export const PERSON_STATUSES = ["ativo", "inativo"] as const;
export const PERSON_DECISION_ROLES = [
  "decisor-economico",
  "decisor-tecnico",
  "comprador",
  "usuario",
  "influenciador",
  "patrocinador",
  "detrator",
  "juridico",
  "financeiro",
  "consultor",
  "desconhecido",
] as const;

export class CreatePersonDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  department?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  emails?: string[];

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  phones?: string[];

  @ApiProperty({ required: false, enum: PERSON_INFLUENCES })
  @IsOptional()
  @IsIn(PERSON_INFLUENCES)
  influence?: (typeof PERSON_INFLUENCES)[number];

  @ApiProperty({ required: false, enum: PERSON_DECISION_ROLES })
  @IsOptional()
  @IsIn(PERSON_DECISION_ROLES)
  decisionRole?: (typeof PERSON_DECISION_ROLES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  ownerUserId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  lastInteractionAt?: string;

  @ApiProperty({ required: false, enum: PERSON_STATUSES })
  @IsOptional()
  @IsIn(PERSON_STATUSES)
  status?: (typeof PERSON_STATUSES)[number];

  /** Vincula a uma empresa já na criação (opcional) — mesmo padrão de `PersonCompanyLink`. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  companyId?: string;
}
