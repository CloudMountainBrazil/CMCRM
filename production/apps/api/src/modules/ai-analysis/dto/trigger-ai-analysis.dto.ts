import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

export class TriggerAiAnalysisDto {
  @ApiProperty({
    description:
      "Pedido real em linguagem natural, ex. 'win rate deste ano vs. ano anterior por trimestre'",
  })
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  prompt!: string;
}
