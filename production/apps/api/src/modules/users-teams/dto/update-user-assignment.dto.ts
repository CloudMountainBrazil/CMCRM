import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsUUID } from "class-validator";

/** "Atribuir papel/perfil de acesso real" (doc 10 §3) a um usuário já existente. */
export class UpdateUserAssignmentDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  permissionProfileId?: string;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsUUID()
  teamId?: string | null;
}
