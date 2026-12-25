import { ApiProperty } from "@nestjs/swagger";
import {
  IsIn,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from "class-validator";
import type { TargetSource } from "db";
import { METRIC_KEYS } from "../metric-catalog.js";

export class CreateSalesTargetDto {
  @ApiProperty({
    required: false,
    description:
      "Alvo: vendedor. Omitir userId E teamId = meta da ORGANIZAÇÃO (topo da cascata, doc 14 Fase 5).",
  })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiProperty({ required: false, description: "Alvo: equipe (nunca junto com userId)" })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiProperty({ enum: METRIC_KEYS, default: "receita_ganha" })
  @IsOptional()
  @IsIn(METRIC_KEYS)
  metricKey?: string;

  @ApiProperty()
  @IsISO8601()
  periodStart!: string;

  @ApiProperty()
  @IsISO8601()
  periodEnd!: string;

  @ApiProperty({ description: "Valor-alvo na unidade da métrica (R$, quantidade, %, dias, horas)" })
  @IsNumber()
  @Min(0)
  targetValue!: number;

  @ApiProperty({
    required: false,
    description:
      "Meta acima desta na cascata (organização → equipe → vendedor). Precisa ser da mesma métrica e período.",
  })
  @IsOptional()
  @IsUUID()
  parentTargetId?: string;

  @ApiProperty({
    required: false,
    enum: ["lider", "pessoal"],
    description:
      "`pessoal` = meta que o próprio usuário define para si, lida também pela liderança, alterada só por ele, fora do forecast oficial.",
  })
  @IsOptional()
  @IsIn(["lider", "pessoal"])
  source?: TargetSource;

  @ApiProperty({
    required: false,
    description: "Rótulo livre para diferenciar metas do mesmo tipo",
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;

  @ApiProperty({ required: false, description: "Só usado em métricas monetárias" })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;
}
