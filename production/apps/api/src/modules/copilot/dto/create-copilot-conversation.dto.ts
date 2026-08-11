import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength } from "class-validator";

export class CreateCopilotConversationDto {
  @ApiPropertyOptional({
    description:
      "Título opcional da conversa — se omitido, fica nulo até a primeira mensagem real.",
  })
  @IsString()
  @IsOptional()
  @MaxLength(120)
  title?: string;
}
