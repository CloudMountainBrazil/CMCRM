import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsISO8601,
  IsOptional,
  IsString,
  MinLength,
  ValidateIf,
} from "class-validator";

/**
 * Edição (assunto, data/hora, participantes) e arquivamento de reunião — sem rota `DELETE`.
 * `archived: true` arquiva; `false` desarquiva (só org_admin, `MeetingsService.update`).
 * `ValidateIf` em vez de `IsOptional` nas colunas `not null`: `null` é 400, não erro de banco.
 */
export class UpdateMeetingDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;

  @ApiProperty({ required: false })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  title?: string;

  @ApiProperty({ required: false })
  @ValidateIf((_, value) => value !== undefined)
  @IsISO8601()
  scheduledAt?: string;

  @ApiProperty({ required: false, type: [String] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  attendeeNames?: string[];

  /** Conflito de edição: o `updatedAt` que a tela leu. Divergiu = 409, nada é gravado. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string;
}
