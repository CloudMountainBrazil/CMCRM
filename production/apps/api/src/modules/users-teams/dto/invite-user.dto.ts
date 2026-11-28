import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";

/**
 * "Convidar usuário real" (doc 10 §3, Fase 1): cria a conta — uma linha em `users` com
 * `status='convite-pendente'` e senha temporária, que força a troca no primeiro login. Não
 * existe entrega de e-mail; o convite é a criação da conta em si, não um e-mail.
 */
export class InviteUserDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty({
    description: "Slug de um perfil de acesso DESTA organização (inclusive os criados por ela).",
  })
  @IsString()
  // Fase 1 do doc 14: era um `@IsIn` com os 4 slugs de sistema — o que impedia convidar
  // alguém já com um perfil criado pela própria organização, justamente o que a fase veio
  // entregar. A existência do slug é validada contra o banco, escopada por tenant, em
  // `UsersTeamsService.inviteUser` (404 quando não existe).
  @MaxLength(60)
  permissionProfileSlug!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  teamId?: string;
}
