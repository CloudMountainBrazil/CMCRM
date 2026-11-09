import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsISO8601, IsOptional, IsString, MaxLength } from "class-validator";
import {
  CHART_TYPES,
  DIMENSIONS,
  METRICS,
  type CustomFieldReportDimension,
} from "../report-metrics.js";
import { IsReportDimension } from "./is-report-dimension.decorator.js";

export class CreateReportDefinitionDto {
  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: METRICS })
  @IsIn(METRICS)
  metric!: (typeof METRICS)[number];

  /**
   * U-CRMB-22 FECHO: aceita as dimensões nativas OU `custom:<field_definition_id>`
   * (`IsReportDimension` — ver docstring lá para a divisão de responsabilidade entre forma e
   * existência real). `enum: DIMENSIONS` no Swagger continua só documentando a lista nativa —
   * o formato `custom:<uuid>` é dinâmico por organização, não cabe num enum fixo.
   */
  @ApiProperty({ enum: DIMENSIONS, required: false })
  @IsOptional()
  @IsReportDimension()
  dimension?: (typeof DIMENSIONS)[number] | CustomFieldReportDimension;

  @ApiProperty({ enum: CHART_TYPES })
  @IsIn(CHART_TYPES)
  chartType!: (typeof CHART_TYPES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  periodStart?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  periodEnd?: string;
}
