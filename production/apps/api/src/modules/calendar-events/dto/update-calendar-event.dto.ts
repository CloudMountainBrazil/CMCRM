import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";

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

  /**
   * Fase 10 do doc 14 (D34) — vínculo com o CRM. Setado, é o critério MAIS PRECISO que o
   * Read.ai usa para casar automaticamente uma reunião (`processReadAiMeetingActivity`,
   * `infra/temporal/src/activities.ts`, roda antes do domínio de e-mail). `company_id` é
   * sempre derivado da oportunidade pelo service, nunca aceito direto aqui — vincular só a
   * empresa, sem oportunidade específica, ficou fora do escopo desta fase. `null` explícito
   * desfaz o vínculo (e o `company_id` denormalizado junto); campo ausente preserva o valor
   * atual (mesmo padrão dos demais campos deste DTO).
   */
  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  opportunityId?: string | null;

  /** CRM-V: substitui a lista de participantes (só o dono). */
  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID("all", { each: true })
  attendeeUserIds?: string[];
}
