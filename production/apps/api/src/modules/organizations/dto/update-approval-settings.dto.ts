import { ApiProperty } from "@nestjs/swagger";
import { IsNumber, Max, Min } from "class-validator";

export class UpdateApprovalSettingsDto {
  @ApiProperty({
    description:
      "Percentual de desconto (0-100) acima do qual uma proposta exige aprovação real (módulo approvals)",
  })
  @IsNumber()
  @Min(0)
  @Max(100)
  discountApprovalThresholdPercent!: number;
}
