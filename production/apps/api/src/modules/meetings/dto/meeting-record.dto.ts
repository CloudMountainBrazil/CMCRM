import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";

export const MEETING_SITUATIONS = ["agendada", "realizada", "nao_realizada", "cancelada"] as const;

export class SaveMeetingRecordDto {
  @ApiProperty({ required: false, enum: MEETING_SITUATIONS })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(MEETING_SITUATIONS)
  situation?: (typeof MEETING_SITUATIONS)[number];

  @ApiProperty({ required: false })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(5000)
  outcome?: string;

  @ApiProperty({ required: false })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(200_000)
  notesText?: string;

  /** Conflito de edição: o `updatedAt` que a tela leu. Divergiu = 409, nada é gravado. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string;
}

export class ConfirmMeetingActionDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  suggestionId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  assigneeUserId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  dueAt?: string;
}

export class ConfirmMeetingActionsDto {
  @ApiProperty({ type: [ConfirmMeetingActionDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ConfirmMeetingActionDto)
  items!: ConfirmMeetingActionDto[];
}
