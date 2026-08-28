import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";

/**
 * F6 do doc 16 (D13) — quem passa a ser o dono de uma oportunidade que nasceu sem dono.
 *
 * `@IsUUID` e não texto livre: o `ValidationPipe` global recusa aqui, com 400 e o formato de erro
 * do produto, o que de outro modo chegaria ao Postgres como `invalid input syntax for type uuid` —
 * um 500 sobre um erro de quem chamou.
 */
export class AssignOwnerDto {
  @ApiProperty({ description: "Usuário desta organização que passa a ser o responsável" })
  @IsUUID()
  ownerUserId!: string;
}
