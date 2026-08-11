import { ApiProperty } from "@nestjs/swagger";
import { IsString, IsUUID, MaxLength } from "class-validator";

export class SaveAiAnalysisDto {
  @ApiProperty({
    description:
      "Id da execução real (`ai_runs.id`) já concluída (`status='concluido'`) que gerou a análise a salvar.",
  })
  @IsUUID()
  runId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;
}
