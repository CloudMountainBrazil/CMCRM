import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MinLength } from "class-validator";

export const TASK_PRIORITIES = ["alta", "media", "baixa"] as const;
/** 'sistema' (Fase 21, doc 12 §3 Tema 8) — tarefa criada por `runSlaSweep` (fechamento atrasado), nunca por uma pessoa. */
export const TASK_ORIGINS = ["manual", "ia", "reuniao", "sistema"] as const;

export class CreateTaskDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  assigneeUserId?: string;

  @ApiProperty({ required: false, enum: TASK_PRIORITIES })
  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: (typeof TASK_PRIORITIES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  dueAt?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  opportunityId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  personId?: string;

  @ApiProperty({ required: false, enum: TASK_ORIGINS })
  @IsOptional()
  @IsIn(TASK_ORIGINS)
  origin?: (typeof TASK_ORIGINS)[number];
}
