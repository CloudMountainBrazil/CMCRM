import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsString, IsUUID, MaxLength } from "class-validator";

/**
 * Fase 1 do doc 14. `reassignToUserId` é opcional de propósito: nem todo desligamento tem
 * substituto definido no mesmo instante, e forçar a escolha faria o administrador atribuir a
 * carteira a qualquer um só para conseguir concluir a desativação. Sem ele, a carteira fica
 * como está e pode ser movida depois — o que a UI deixa explícito.
 */
export class DeactivateUserDto {
  @ApiProperty({
    required: false,
    description:
      "Usuário ativo que assume a carteira (empresas, pessoas, oportunidades, leads, tarefas, comunicações e equipes geridas).",
  })
  @IsOptional()
  @IsUUID()
  reassignToUserId?: string;

  @ApiProperty({ required: false, description: "Motivo registrado na trilha de auditoria." })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}
