import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MinLength } from "class-validator";
import type { DealType } from "db";
import { DEAL_TYPES } from "./deal-types.js";

export class UpdatePipelineDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  /**
   * `null` explícito desliga o roteamento automático para este pipeline (ele continua
   * existindo). Omitir o campo não altera o tipo atual.
   */
  @ApiProperty({ required: false, enum: DEAL_TYPES, nullable: true })
  @IsOptional()
  @IsIn([...DEAL_TYPES, null])
  dealType?: DealType | null;
}
