import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsNumber,
  IsDateString,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  MaxLength,
  IsInt,
  Min,
  Max,
  IsArray,
  ArrayMaxSize,
  ValidateNested,
} from "class-validator";

export const LEAD_ORIGINS = [
  "whatsapp",
  "formulario",
  "email",
  "evento",
  "indicacao",
  "importacao",
  "api",
  "integracao",
  "manual",
] as const;
/** Dados que identificam a licitação de um lead criado à mão: entram na mesma porta das fontes. */
export class LicitacaoDto {
  @IsString() @MinLength(2) @MaxLength(300) orgao!: string;
  @IsOptional() @IsString() @MaxLength(20) cnpj?: string;
  @IsOptional() @IsString() @MaxLength(80) processo?: string;
  @IsOptional() @IsString() @MaxLength(80) numero?: string;
  @IsInt() @Min(1990) @Max(2200) ano!: number;
  /** Para a regra "Pode ser repetida" quando o número não bate. */
  @IsOptional() @IsString() @MaxLength(2000) objeto?: string;
  @IsOptional() @IsNumber() @Min(0) valor?: number;
  @IsOptional() @IsDateString() prazo?: string;
}

export const LEAD_STATUSES = [
  "novo",
  "em-qualificacao",
  "qualificado",
  "descartado",
  "convertido",
] as const;

export class CreateLeadDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  contactName?: string;

  @ApiProperty({ enum: LEAD_ORIGINS })
  @IsIn(LEAD_ORIGINS)
  origin!: (typeof LEAD_ORIGINS)[number];

  @ApiProperty()
  @IsString()
  @MinLength(1)
  channelHandle!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  message?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  ownerUserId?: string;

  /**
   * U-CRMB-22 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). Valores de campo personalizado por
   * `fieldDefinitionId` — validados/gravados na MESMA transação de `create()`
   * (`CustomFieldValuesService.setManyOnCreate`): campo obrigatório ausente aqui é 400
   * atômico, não um lead criado sem o campo que a organização marcou como obrigatório.
   */
  @ApiProperty({ required: false, type: Object, additionalProperties: true })
  @IsOptional()
  @IsObject()
  customFields?: Record<string, string | number | boolean | null>;

  @ApiProperty({ required: false })
  @IsOptional()
  @ValidateNested()
  @Type(() => LicitacaoDto)
  bid?: LicitacaoDto;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  distinctFrom?: string[];
}
