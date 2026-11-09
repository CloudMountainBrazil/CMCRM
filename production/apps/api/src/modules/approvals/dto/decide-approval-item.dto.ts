import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsString, MinLength } from "class-validator";

export const APPROVAL_ITEM_DECISIONS = ["aprovado", "rejeitado"] as const;

export class DecideApprovalItemDto {
  @ApiProperty({ enum: APPROVAL_ITEM_DECISIONS })
  @IsIn(APPROVAL_ITEM_DECISIONS)
  decision!: (typeof APPROVAL_ITEM_DECISIONS)[number];

  /**
   * U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — D-AUTOAPROVACAO (dono, 08/11/2026): "toda
   * decisão exige justificativa", para aprovar e para rejeitar, autoaprovação ou não.
   */
  @ApiProperty({
    description: "Justificativa da decisão — obrigatória para aprovar ou rejeitar.",
  })
  @IsString()
  @MinLength(3, { message: "justificativa precisa de pelo menos 3 caracteres" })
  justification!: string;
}
