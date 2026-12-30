import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from "class-validator";
import { IDIOMAS, MODOS_DE_ORIENTACAO, type ProjectSheet } from "../presales-sheet.js";

/**
 * ACH-E-02 (L6): os campos OBRIGATÓRIOS da ficha não são validados aqui. Aqui só se confere o TIPO
 * do que chegou (texto é texto); "o que falta" é regra de negócio e vive em `faltamNaFicha()`,
 * chamada por `PresalesService.criarDemanda`, que devolve 422 com a lista legível. Quando o DTO
 * recusava campo ausente, o `ValidationPipe` global respondia 400 antes de o serviço rodar e a
 * lista nunca chegava à tela.
 *
 * A ficha confirmada pelo vendedor (D09). Os campos e o `required` vêm de `ProjectSheet` da spec
 * `docs/cdc/16-contratos/presales-inbound.v1.yaml` — não são escolha desta tela.
 */
export class ProjectSheetDto implements ProjectSheet {
  @ApiProperty()
  @IsOptional()
  @IsString()
  title!: string;

  @ApiProperty()
  @IsOptional()
  @IsString()
  vertical!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  vertical_id?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  subvertical?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  subvertical_id?: string;

  @ApiProperty()
  @IsOptional()
  @IsString()
  description!: string;

  @ApiProperty({ description: "AAAA-MM-DD — prazo de entrega da proposta/edital" })
  @IsOptional()
  @IsString()
  deadline!: string;

  @ApiProperty({ description: "AAAA-MM-DD" })
  @IsOptional()
  @IsString()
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
  @IsOptional()
  @IsString()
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
    description: "Documentos a enviar. Obrigatório: lista vazia = nenhum; ausente = recusado",
  })
  @IsOptional()
  @IsArray()
  @IsUUID("4", { each: true })
  documentIds?: string[];

  @ApiProperty({
    required: false,
    description: "sha256 conferido na tela, por documento marcado",
  })
  @IsOptional()
  @IsObject()
  documentHashes?: Record<string, string>;

  @ApiProperty({
    required: false,
    description:
      "Chave desta confirmação (UUID), gerada ao abrir a prévia. Obrigatória: repetir devolve a mesma demanda",
  })
  @IsOptional()
  @IsUUID()
  clientRequestId?: string;

  @ApiProperty({
    required: false,
    description: "Sequência da última demanda que a prévia mostrava (0 = nenhuma). Obrigatória",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  baseSequence?: number;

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

export class ReenviarDemandaDto {
  @ApiProperty({ required: false, description: "Quem reenvia confirma o envio. Obrigatório" })
  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}
