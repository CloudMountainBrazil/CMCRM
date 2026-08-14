import { IsIn, IsString, MaxLength, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

/** Agendamento de análise recorrente (doc 14 Fase 6, escopo 3). */
export class CreateAnalysisScheduleDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ description: "Pedido que será enviado ao agente a cada disparo." })
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  prompt!: string;

  @ApiProperty({ enum: ["diaria", "semanal", "mensal"] })
  @IsIn(["diaria", "semanal", "mensal"])
  cadence!: string;
}
