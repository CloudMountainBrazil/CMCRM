import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsISO8601, IsOptional, IsString, MaxLength } from "class-validator";
import { CHART_TYPES, DIMENSIONS, METRICS } from "../report-metrics.js";

export class CreateReportDefinitionDto {
  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: METRICS })
  @IsIn(METRICS)
  metric!: (typeof METRICS)[number];

  @ApiProperty({ enum: DIMENSIONS, required: false })
  @IsOptional()
  @IsIn(DIMENSIONS)
  dimension?: (typeof DIMENSIONS)[number];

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
