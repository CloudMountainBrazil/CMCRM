import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, MinLength } from "class-validator";

/**
 * "Convidar usuário real" (doc 10 §3, Fase 1): cria de verdade um usuário no Keycloak (com
 * senha temporária — força troca no primeiro login, mesma feature real já validada em
 * CMSaaS/PreSales) e uma linha em `users` com `status='convite-pendente'`. Não há SMTP
 * configurado no realm (achado do fork de investigação desta fase) — não existe entrega de
 * e-mail real; o convite é a criação da conta em si, não um e-mail.
 */
export class InviteUserDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty({ enum: ["executivo-comercial", "gestor-comercial", "pre-vendas", "visualizador"] })
  @IsIn(["executivo-comercial", "gestor-comercial", "pre-vendas", "visualizador"])
  permissionProfileSlug!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  teamId?: string;
}
