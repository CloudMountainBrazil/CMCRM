import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";

export const CALENDAR_EVENT_TARGET_KINDS = [
  "integration_connection",
  "calendar_connection",
] as const;

/**
 * Ausente = evento manual, local-only, nunca empurrado a nenhum provedor (doc 12 Fase 11.1,
 * decisão 1 do proprietário do produto — `calendar_events` importa/guarda qualquer coisa, não
 * só o que é sincronizado). Presente = evento sincronizado, escrito de volta ao provedor real
 * antes de persistir localmente — `kind` decide se a conexão é a org-level já existente
 * (`integration_connections`, Google Workspace/Microsoft 365) ou a standalone nova
 * (`integration_calendar_connections`, Google Calendar sem Workspace).
 */
export class CalendarEventTargetDto {
  @ApiProperty({ enum: CALENDAR_EVENT_TARGET_KINDS })
  @IsIn(CALENDAR_EVENT_TARGET_KINDS)
  kind!: (typeof CALENDAR_EVENT_TARGET_KINDS)[number];

  @ApiProperty()
  @IsUUID()
  id!: string;
}

export class CreateCalendarEventDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title!: string;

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

  @ApiProperty()
  @IsISO8601()
  startsAt!: string;

  @ApiProperty()
  @IsISO8601()
  endsAt!: string;

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  allDay?: boolean;

  /** IANA (ex. "America/Sao_Paulo"). Ausente = fuso da organização (`organizations.timezone`). */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiProperty({ required: false, type: CalendarEventTargetDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CalendarEventTargetDto)
  target?: CalendarEventTargetDto;

  /** CRM-V: usuários da organização que também veem o evento (o dono sempre vê). */
  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID("all", { each: true })
  attendeeUserIds?: string[];
}
