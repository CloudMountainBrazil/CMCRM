import { IsString, MaxLength, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

/**
 * Pergunta livre do usuário sobre a conta (doc 14 Fase 6, escopo 1 — Q&A com escopo travado).
 *
 * ⚠ O limite de 500 caracteres não é estético: cada pergunta vira tokens pagos, e um campo sem
 * teto é um jeito silencioso de queimar o orçamento de IA da organização por uma requisição só.
 */
export class AskAccountQuestionDto {
  @ApiProperty({ description: "Pergunta em linguagem natural sobre esta conta." })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  question!: string;
}
