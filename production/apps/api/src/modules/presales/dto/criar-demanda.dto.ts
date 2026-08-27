import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { IDIOMAS, MODOS_DE_ORIENTACAO, type ProjectSheet } from "../presales-sheet.js";

/**
 * A ficha confirmada pelo vendedor (D09). Os campos e o `required` vêm de `ProjectSheet` da spec
 * `docs/cdc/16-contratos/presales-inbound.v1.yaml` — não são escolha desta tela.
 */
export class ProjectSheetDto implements ProjectSheet {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  vertical!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  description!: string;

  @ApiProperty({ description: "AAAA-MM-DD — prazo de entrega da proposta/edital" })
  @IsString()
  @MinLength(10)
  deadline!: string;

  @ApiProperty({ description: "AAAA-MM-DD" })
  @IsString()
  @MinLength(10)
  proposal_validity_date!: string;

  @ApiProperty({ required: false, enum: IDIOMAS })
  @IsOptional()
  @IsIn(IDIOMAS)
  output_language?: (typeof IDIOMAS)[number];

  @ApiProperty({ required: false, enum: IDIOMAS })
  @IsOptional()
  @IsIn(IDIOMAS)
  proposal_language?: (typeof IDIOMAS)[number];

  @ApiProperty({ enum: MODOS_DE_ORIENTACAO })
  @IsIn(MODOS_DE_ORIENTACAO)
  ai_orientation_mode!: (typeof MODOS_DE_ORIENTACAO)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  ai_orientation_text?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  procurement_modality?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  procurement_subtype?: string;
}

export class CriarDemandaDto {
  @ApiProperty({ type: ProjectSheetDto })
  @IsObject()
  @ValidateNested()
  @Type(() => ProjectSheetDto)
  sheet!: ProjectSheetDto;

  @ApiProperty({ required: false, description: "O que o vendedor precisa da pré-venda" })
  @IsOptional()
  @IsString()
  objective?: string;

  @ApiProperty({
    required: false,
    description: "Documentos a enviar; omitido = todos os que já têm hash",
  })
  @IsOptional()
  @IsArray()
  @IsUUID("4", { each: true })
  documentIds?: string[];

  /**
   * O CRM não tem coluna de margem (medido em 27/08/2026). D33 quer que quem assume veja todos os
   * dados comerciais, então o campo existe no formulário e viaja quando preenchido — e fica
   * ausente quando não, em vez de viajar como zero.
   */
  @ApiProperty({
    required: false,
    description: "Margem em % — viaja no envelope, não é gravada na oportunidade",
  })
  @IsOptional()
  @IsNumber()
  @Min(-100)
  @Max(100)
  marginPercent?: number;
}
