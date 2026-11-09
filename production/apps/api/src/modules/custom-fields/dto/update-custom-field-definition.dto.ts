import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MinLength,
} from "class-validator";

/**
 * `entityType`/`fieldType` NÃO entram aqui de propósito: trocar o tipo depois de o campo já
 * ter valor gravado corromperia o sentido das colunas `value_*` existentes em
 * `custom_field_values` (um campo 'number' virando 'select' deixaria `value_number` orfão).
 * Quem quiser mudar o tipo precisa excluir (soft delete) e criar outro.
 */
export class UpdateCustomFieldDefinitionDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  label?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  showInForm?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  showInDetail?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  showInList?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  showInFilter?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiProperty({
    required: false,
    type: [String],
    description: "Substitui o conjunto de opções inteiro (só fieldType = 'select')",
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  options?: string[];
}
