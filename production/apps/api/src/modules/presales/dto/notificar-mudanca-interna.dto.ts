import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsUUID } from "class-validator";

/**
 * F12 do doc 16 — o corpo que o worker manda pelo canal interno (worker→API, Fase 1 do doc 20)
 * ao mudar o `delivery_status` de uma demanda. Só os IDs e o motivo: o estado em si, quem lê
 * refaz pela leitura tenant-scoped de sempre (`listarDemandas`).
 */
export class NotificarMudancaInternaDto {
  @ApiProperty()
  @IsUUID()
  organizationId!: string;

  @ApiProperty()
  @IsUUID()
  opportunityId!: string;

  @ApiProperty()
  @IsUUID()
  demandId!: string;

  @ApiProperty({ enum: ["delivering", "delivered", "failed"] })
  @IsIn(["delivering", "delivered", "failed"])
  reason!: "delivering" | "delivered" | "failed";
}
