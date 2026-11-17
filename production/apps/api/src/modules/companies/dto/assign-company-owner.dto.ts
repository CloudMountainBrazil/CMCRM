import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";

/** Corpo de `PATCH /companies/sem-dono/:id/dono` — o responsável é obrigatório (não limpa). */
export class AssignCompanyOwnerDto {
  @ApiProperty()
  @IsUUID()
  ownerUserId!: string;
}
