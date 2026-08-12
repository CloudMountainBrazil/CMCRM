import { ApiProperty } from "@nestjs/swagger";
import { ArrayUnique, IsArray, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { CAPABILITY_KEYS } from "../capability.js";

/**
 * Fase 1 do doc 14: a organização passa a criar perfis próprios. `slug` NÃO entra aqui — é
 * derivado do nome pelo serviço, para não deixar o cliente escolher uma chave que colida com
 * a dos perfis de sistema (que a migration 0036 usa para religar usuários).
 */
export class CreatePermissionProfileDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  name!: string;

  @ApiProperty({ required: false, description: "Cargo sugerido, só descritivo" })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  jobRole?: string;

  @ApiProperty({
    isArray: true,
    type: String,
    description: `Capacidades aplicadas de verdade por um guard: ${CAPABILITY_KEYS.join(", ")}`,
  })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  capabilities!: string[];
}
