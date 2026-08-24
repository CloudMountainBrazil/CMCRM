import { ApiProperty } from "@nestjs/swagger";
import { IsDateString } from "class-validator";

/** Fase 5 do doc 14, item 2 — "Planejar atualização". */
export class ScheduleUpdateDto {
  @ApiProperty({
    description:
      "Data e hora (ISO 8601) em que a atualização deve ser disparada. Precisa ser no futuro — para agora, use /updates/apply-now.",
    example: "2026-08-25T03:00:00.000Z",
  })
  @IsDateString()
  paraQuando!: string;
}
