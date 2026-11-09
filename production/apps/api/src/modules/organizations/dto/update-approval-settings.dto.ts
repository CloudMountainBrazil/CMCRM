import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsNumber, IsOptional, Max, Min } from "class-validator";

export class UpdateApprovalSettingsDto {
  @ApiProperty({
    description:
      "Percentual de desconto (0-100) acima do qual uma proposta exige aprovação real (módulo approvals)",
  })
  @IsNumber()
  @Min(0)
  @Max(100)
  discountApprovalThresholdPercent!: number;

  /**
   * Fase 8 (doc 14 §8.2, D30, migration 0063) — opcional para não quebrar quem já chama este
   * endpoint só para mover o teto de auto-aprovação; quando omitido, o interruptor não muda.
   */
  @ApiProperty({
    required: false,
    description:
      "Se aprovação de desconto acima do teto é permitida nesta organização. Desligado, a fila só permite rejeitar (comportamento anterior à Fase 3), mesmo para o Administrador da Organização.",
  })
  @IsOptional()
  @IsBoolean()
  discountEscalationEnabled?: boolean;

  /**
   * U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033, migration 0096) — D-AUTOAPROVACAO (dono,
   * 08/11/2026): o solicitante de uma aprovação de desconto NÃO decide a própria, a não ser
   * que a organização ligue esta exceção explicitamente. Opcional pelo mesmo motivo de
   * `discountEscalationEnabled`: quando omitido, o interruptor não muda.
   */
  @ApiProperty({
    required: false,
    description:
      "Exceção à regra de segregação de aprovação de desconto: se `true`, quem solicitou a aprovação pode decidi-la (ainda exige justificativa). Default da organização é `false` (proibido).",
  })
  @IsOptional()
  @IsBoolean()
  discountSelfDecisionAllowed?: boolean;
}
