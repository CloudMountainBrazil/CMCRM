import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from "class-validator";
import {
  CUSTOM_FIELD_ENTITY_TYPES,
  CUSTOM_FIELD_KEY_PATTERN,
  CUSTOM_FIELD_TYPES,
  type CustomFieldEntityType,
  type CustomFieldType,
} from "../custom-fields.constants.js";

export class CreateCustomFieldDefinitionDto {
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITY_TYPES })
  @IsIn(CUSTOM_FIELD_ENTITY_TYPES)
  entityType!: CustomFieldEntityType;

  @ApiProperty({
    description:
      "Identificador estável (minúsculo, sem espaço) — usado por import CSV e API, nunca renomeado",
  })
  @IsString()
  @Matches(CUSTOM_FIELD_KEY_PATTERN, {
    message: "key precisa ser minúsculo, começar com letra e usar só letras/números/underscore",
  })
  key!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  label!: string;

  @ApiProperty({ enum: CUSTOM_FIELD_TYPES })
  @IsIn(CUSTOM_FIELD_TYPES)
  fieldType!: CustomFieldType;

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  showInForm?: boolean;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  showInDetail?: boolean;

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  showInList?: boolean;

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  showInFilter?: boolean;

  @ApiProperty({ required: false, default: 0 })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiProperty({
    required: false,
    type: [String],
    description:
      "Rótulos das opções, só para fieldType = 'select' (seleção única, dono 09/11/2026)",
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  options?: string[];
}
