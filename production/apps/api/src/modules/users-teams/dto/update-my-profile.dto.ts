import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString } from "class-validator";

/**
 * Auto-atualização do PRÓPRIO perfil (`PATCH /users/me`) — diferente de
 * `UpdateUserAssignmentDto` (admin atribui equipe/perfil a OUTRO usuário). Sem validação de
 * formato de telefone: preenchido livremente pelo próprio usuário, sem padrão internacional
 * forçado.
 */
export class UpdateMyProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  jobTitle?: string;
}
