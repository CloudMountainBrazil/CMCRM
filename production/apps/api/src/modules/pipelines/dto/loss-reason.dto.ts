import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

const aparar = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;
/** ":" separa o motivo da explicação em "Outro: …"; um nome com ":" confundiria o relatório. */
const SEM_DOIS_PONTOS = /^[^:]*$/;

export class CreateLossReasonDto {
  @ApiProperty()
  @Transform(aparar)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(SEM_DOIS_PONTOS, { message: "o nome do motivo não pode ter dois-pontos" })
  label!: string;
}

export class UpdateLossReasonDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @Transform(aparar)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(SEM_DOIS_PONTOS, { message: "o nome do motivo não pode ter dois-pontos" })
  label?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
