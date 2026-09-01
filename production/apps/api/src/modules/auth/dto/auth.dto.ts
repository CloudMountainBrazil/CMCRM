import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsString, MaxLength, MinLength } from "class-validator";

/**
 * F4 do doc 17 — os corpos das rotas de autenticação.
 *
 * O `@MaxLength` em toda senha não é capricho: `scrypt` deriva sobre a entrada inteira, e uma
 * senha de 1 MB é ~1 MB de trabalho por tentativa. É a borda que impede que o próprio custo da
 * verificação vire o ataque. 200 caracteres passa MUITO longe de qualquer política razoável
 * (o teto do comprimento mínimo é 128).
 *
 * NÃO há `@MinLength` aqui de propósito. O comprimento mínimo é da POLÍTICA da organização, que
 * só se conhece depois de saber quem está entrando — colocar um número neste arquivo criaria um
 * segundo lugar dizendo o mínimo, livre para divergir do que o administrador configurou. Quem
 * recusa por comprimento é `violacoesDaPolitica`, no servidor, com o número certo.
 */
const TETO_DE_SENHA = 200;

export class LoginDto {
  @ApiProperty({ example: "alguem@empresa.com.br" })
  @IsEmail({}, { message: "informe um e-mail válido" })
  @MaxLength(320)
  email!: string;

  @ApiProperty({ description: "A senha, em claro sobre TLS. Nunca é registrada em log." })
  @IsString()
  @MinLength(1, { message: "informe a senha" })
  @MaxLength(TETO_DE_SENHA)
  senha!: string;
}

export class RefreshDto {
  @ApiProperty({ description: "O refresh token devolvido pelo login ou pela renovação anterior." })
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  refreshToken!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ description: "A senha atual — exigida também na troca obrigatória." })
  @IsString()
  @MinLength(1, { message: "informe a senha atual" })
  @MaxLength(TETO_DE_SENHA)
  senhaAtual!: string;

  @ApiProperty({ description: "A senha nova. Quem valida contra a política é o servidor." })
  @IsString()
  @MinLength(1, { message: "informe a senha nova" })
  @MaxLength(TETO_DE_SENHA)
  senhaNova!: string;
}
