import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsISO8601, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/**
 * Sem `target`/`kind` — a conexão de um evento sincronizado é imutável após criado (doc 12 Fase
 * 11.1, recorte de escopo real): trocar de provedor exige excluir e recriar, não "re-apontar"
 * um evento já existente. Campos ausentes preservam o valor atual (mesmo padrão de
 * `PartialType`, escrito à mão aqui por causa do `target` que NÃO deve herdar).
 */
export class UpdateCalendarEventDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  location?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  startsAt?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  endsAt?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  allDay?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  timezone?: string;
}
