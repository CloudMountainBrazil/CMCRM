import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/** Pergunta nova (sem `threadId`) ou refinamento de uma conversa existente (com `threadId`). */
export class AskAiAnalysisDto {
  @ApiProperty({ description: "Pedido em linguagem natural." })
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  prompt!: string;

  @ApiPropertyOptional({ description: "Conversa a refinar. Ausente = análise nova." })
  @IsOptional()
  @IsUUID()
  threadId?: string;

  @ApiPropertyOptional({ description: "Título da conversa nova." })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;
}
