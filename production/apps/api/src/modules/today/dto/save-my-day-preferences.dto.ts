import { ArrayMaxSize, IsArray, IsString } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

/** Blocos do Meu Dia que o usuário escolheu ocultar (D17). Validados contra a lista real em `TodayPreferencesService`. */
export class SaveMyDayPreferencesDto {
  @ApiProperty({ type: [String], description: "Chaves dos blocos ocultos." })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  hiddenBlocks!: string[];
}
