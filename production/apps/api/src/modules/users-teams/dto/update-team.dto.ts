import { ApiProperty } from "@nestjs/swagger";
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";

/**
 * Fase 1 do doc 14: equipes só podiam ser criadas. `managerUserId` aceita `null`
 * explicitamente (tirar o gestor é uma operação legítima), por isso o `ValidateIf` — sem ele
 * `@IsUUID()` recusaria o `null`.
 */
export class UpdateTeamDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(240)
  description?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  managerUserId?: string | null;
}

export class SetTeamActiveDto {
  @ApiProperty()
  @IsBoolean()
  isActive!: boolean;
}
