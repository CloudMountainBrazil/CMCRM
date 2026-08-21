import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";

export const PROMOTION_STATES = ["aprovada", "recusada"] as const;

/**
 * A decisão do dono sobre uma proposta de promoção (D03). `'proposta'` existe na tabela como
 * estado, mas NÃO é aceito aqui: propor é o que o sistema faz sozinho a partir da medição, e
 * este endpoint é justamente o que só o humano pode fazer.
 */
export class DecidePromotionDto {
  @ApiProperty({ enum: PROMOTION_STATES })
  @IsIn(PROMOTION_STATES)
  state!: (typeof PROMOTION_STATES)[number];

  @ApiProperty({ required: false, description: "Nota livre do decisor, guardada na trilha" })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
