import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MinLength } from "class-validator";
import type { DealType } from "db";
import { DEAL_TYPES } from "./deal-types.js";

export class CreatePipelineDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  /**
   * Doc 14 Fase 5 escopo 2: é isto que torna o multi-pipeline funcional. Um pipeline com
   * `dealType` passa a ser o destino automático das oportunidades daquele tipo; sem ele, o
   * pipeline existe e é usável, mas nada cai nele sozinho.
   */
  @ApiProperty({ required: false, enum: DEAL_TYPES })
  @IsOptional()
  @IsIn(DEAL_TYPES)
  dealType?: DealType;
}
