import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsInt, Max, Min } from "class-validator";

/**
 * O limite inferior de 1 dia e o superior de 100 anos batem com o CHECK da migration 0038 —
 * validar aqui devolve 400 legível em vez de um erro de constraint do Postgres.
 */
export class UpsertRetentionPolicyDto {
  @ApiProperty({ minimum: 1, maximum: 36500, description: "Prazo de retenção em dias." })
  @IsInt()
  @Min(1)
  @Max(36500)
  retentionDays!: number;

  @ApiProperty({
    description:
      "Enquanto false, a varredura ignora este tipo de dado — é o estado em que toda política nasce.",
  })
  @IsBoolean()
  enabled!: boolean;
}
