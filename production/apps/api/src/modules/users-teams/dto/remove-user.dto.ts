import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsUUID } from "class-validator";

/** Remoção terminal (apaga a conta no Keycloak e anonimiza a linha) — ver `removeUser`. */
export class RemoveUserDto {
  @ApiProperty({ required: false, description: "Usuário ativo que assume a carteira." })
  @IsOptional()
  @IsUUID()
  reassignToUserId?: string;
}
