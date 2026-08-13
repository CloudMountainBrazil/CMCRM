import { ApiProperty } from "@nestjs/swagger";
import { IsISO8601, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from "class-validator";

/**
 * Doc 14 Fase 5: `sales_targets` ganhou UPDATE (migration 0052). A métrica **não** é editável —
 * trocar a métrica de uma meta já apurada mudaria o significado do histórico dela sem deixar
 * rastro; para isso, apaga-se e cria-se outra.
 */
export class UpdateSalesTargetDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  targetValue?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  periodStart?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  periodEnd?: string;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsUUID()
  parentTargetId?: string | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;
}
