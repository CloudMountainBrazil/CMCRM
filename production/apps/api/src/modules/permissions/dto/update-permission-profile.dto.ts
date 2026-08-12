import { ApiProperty } from "@nestjs/swagger";
import { ArrayUnique, IsArray, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { CAPABILITY_KEYS } from "../capability.js";

/**
 * `slug` e `isSystem` são deliberadamente imutáveis: o slug é a chave estável usada pela
 * migração dos perfis existentes e pelos testes, e "é de sistema" é fato do bootstrap, não
 * escolha de quem edita.
 */
export class UpdatePermissionProfileDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  jobRole?: string;

  @ApiProperty({
    required: false,
    isArray: true,
    type: String,
    description: `Capacidades aplicadas de verdade por um guard: ${CAPABILITY_KEYS.join(", ")}`,
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  capabilities?: string[];
}
