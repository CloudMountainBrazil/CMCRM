import { ApiProperty } from "@nestjs/swagger";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsUUID } from "class-validator";
import { TASK_PRIORITIES } from "./create-task.dto.js";

export const BULK_TASK_ACTIONS = ["complete", "reassign", "set-priority"] as const;

/**
 * doc 14 Fase 7 — ação em massa real de `TasksPage` (seleção múltipla via `DataTable`
 * `selectable`). Teto de 200 no DTO (mesmo raciocínio de `BulkActionDto`/analytics: barrar na
 * borda evita desserializar/validar um corpo gigante antes de rejeitar).
 */
export class BulkTaskActionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID("4", { each: true })
  ids!: string[];

  @ApiProperty({ enum: BULK_TASK_ACTIONS })
  @IsIn(BULK_TASK_ACTIONS)
  action!: (typeof BULK_TASK_ACTIONS)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  assigneeUserId?: string;

  @ApiProperty({ required: false, enum: TASK_PRIORITIES })
  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: (typeof TASK_PRIORITIES)[number];
}
