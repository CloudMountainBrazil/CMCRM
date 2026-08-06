import { ApiProperty } from "@nestjs/swagger";
import { IsIn } from "class-validator";

export const APPROVAL_ITEM_DECISIONS = ["aprovado", "rejeitado"] as const;

export class DecideApprovalItemDto {
  @ApiProperty({ enum: APPROVAL_ITEM_DECISIONS })
  @IsIn(APPROVAL_ITEM_DECISIONS)
  decision!: (typeof APPROVAL_ITEM_DECISIONS)[number];
}
