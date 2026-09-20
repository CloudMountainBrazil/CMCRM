import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/**
 * F4 do doc 17, revisado 19/09/2026 por ordem do dono: a instalação de demonstração pediu que
 * quem administra ENTRE com a senha inicial do usuário E que o produto exija a troca no
 * primeiro acesso — as duas coisas juntas, que o desenho anterior não permitia (senha escolhida
 * sem troca obrigatória, ou senha sorteada com troca obrigatória, nunca as duas).
 *
 * `senhaNova` é opcional de propósito: sem corpo, `redefinirSenha` continua sorteando a senha
 * temporária de sempre. Informada, ela passa pela mesma política da organização que qualquer
 * troca de senha usa (`AuthService.definirSenha` recusa com a mensagem da política) — não há um
 * segundo caminho de validação aqui.
 */
export class RedefinirSenhaDto {
  @ApiProperty({
    required: false,
    description:
      "Senha inicial escolhida por quem administra. Ausente, o servidor sorteia uma temporária " +
      "(comportamento de sempre). Vale a política de senha da organização nos dois casos.",
  })
  @IsOptional()
  @IsString()
  @MinLength(1, { message: "informe a senha nova" })
  @MaxLength(200)
  senhaNova?: string;
}
