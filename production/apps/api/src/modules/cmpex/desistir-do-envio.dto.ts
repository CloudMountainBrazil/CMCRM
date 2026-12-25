import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches, MaxLength } from "class-validator";

export class DesistirDoEnvioDto {
  @ApiProperty({ description: "Por que o aviso não será enviado ao CMPEX." })
  @IsString()
  @Matches(/\S[\s\S]{8,}\S/, { message: "Escreva o motivo com pelo menos 10 caracteres." })
  @MaxLength(500)
  motivo!: string;
}
