import { ApiProperty } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";

export class LookupCnpjDto {
  @ApiProperty({
    description:
      "CNPJ digitado (com ou sem máscara) — validado por dígito verificador antes de consultar a fonte real.",
  })
  @IsString()
  @MinLength(11)
  cnpj!: string;
}
