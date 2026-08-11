import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Min } from "class-validator";

/** Posição 1-based desejada dentro do pipeline — `PipelinesService.reorderStage` renumera as demais etapas em volta. */
export class ReorderStageDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  order!: number;
}
