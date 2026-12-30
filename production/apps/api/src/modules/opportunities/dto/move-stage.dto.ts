import { ApiProperty } from "@nestjs/swagger";
import { IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength } from "class-validator";

/**
 * Corpo de `PATCH /opportunities/:id/stage` — item 43 do doc08: mover para uma etapa com
 * `requires_next_action`/`requires_expected_close_date` (hoje só 'negociacao') exige esses
 * campos já preenchidos na oportunidade OU enviados junto no mesmo request (mesmo UX do
 * protótipo: `pendingValidation`/`pendingAdvance` pedem os campos faltantes antes de mover,
 * sem um segundo round-trip "moveu depois falhou").
 */
export class MoveStageDto {
  @ApiProperty()
  @IsUUID()
  stageId!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  nextAction?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  expectedCloseDate?: string;

  @ApiProperty({
    required: false,
    description: "Exigido pela UI ao mover para etapa tipo 'perdida'",
  })
  @IsOptional()
  @IsString()
  outcomeReason?: string;

  @ApiProperty({
    required: false,
    description: "Data em que a venda foi fechada (AAAA-MM-DD), só ao ganhar; sem ela vale hoje",
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "a data da venda deve ser AAAA-MM-DD" })
  effectiveCloseDate?: string;

  @ApiProperty({ required: false, description: "Obrigatória quando a data é de mês anterior" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  justification?: string;
}

/** Corpo de `PATCH /opportunities/:id/sale-date`: corrige a data de uma venda já ganha. */
export class SaleDateDto {
  @ApiProperty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "a data da venda deve ser AAAA-MM-DD" })
  effectiveCloseDate!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  justification?: string;
}
