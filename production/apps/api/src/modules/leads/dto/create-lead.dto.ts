import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsObject, IsOptional, IsString, IsUUID, MinLength } from "class-validator";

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
}
