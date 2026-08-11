import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, IsUUID, MinLength } from "class-validator";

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
}
