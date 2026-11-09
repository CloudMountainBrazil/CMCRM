import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional } from "class-validator";
import { CreateTaskDto } from "./create-task.dto.js";

export const TASK_STATUSES = [
  "aberta",
  "em-andamento",
  "aguardando",
  "concluida",
  "cancelada",
] as const;

export class UpdateTaskDto extends PartialType(CreateTaskDto) {
  @ApiProperty({ required: false, enum: TASK_STATUSES })
  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: (typeof TASK_STATUSES)[number];

  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — `true` arquiva; `false` desarquiva (só
   * org_admin, `TasksService.update`).
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}
