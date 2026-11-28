import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsUUID } from "class-validator";

/** Remoção terminal (apaga a credencial e anonimiza a linha, mantendo `users.id`) — ver `removeUser`. */
export class RemoveUserDto {
  @ApiProperty({ required: false, description: "Usuário ativo que assume a carteira." })
  @IsOptional()
  @IsUUID()
  reassignToUserId?: string;
}
