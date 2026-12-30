import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from "class-validator";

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

  @ApiProperty({
    description:
      "A senha, em claro sobre TLS. Nunca é registrada em log. Só pode faltar quando `codigoLiberacao` vem sozinho (liberação temporária sem credencial, CMIaM doc 02 §4, passo 7a).",
  })
  @ValidateIf((o: LoginDto) => o.codigoLiberacao === undefined)
  @IsString()
  @MinLength(1, { message: "informe a senha" })
  @MaxLength(TETO_DE_SENHA)
  senha!: string;

  @ApiProperty({
    required: false,
    description:
      "Contingência do CMIaM: código CRM-XXXX-XXXX-XXXX-XXXX do segundo fator (uso único). Só vale com o login único em contingência.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  codigoContingencia?: string;

  @ApiProperty({
    required: false,
    description:
      "Contingência do CMIaM: `grant_code` da liberação temporária. Sozinho vale como entrada sem credencial; com a senha, dispensa o segundo fator.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  codigoLiberacao?: string;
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

export class RecuperarSenhaDto {
  @ApiProperty({ example: "alguem@empresa.com.br" })
  @IsEmail({}, { message: "informe um e-mail válido" })
  @MaxLength(320)
  email!: string;
}

export class RedefinirPorLinkDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  token!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1, { message: "informe a senha nova" })
  @MaxLength(TETO_DE_SENHA)
  senhaNova!: string;
}
