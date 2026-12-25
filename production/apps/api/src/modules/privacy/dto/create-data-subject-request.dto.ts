import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";

/** Pedido do titular (art. 18 da LGPD) — registrado antes de qualquer execução. */
export class CreateDataSubjectRequestDto {
  @ApiProperty({ enum: ["acesso", "esquecimento", "portabilidade"] })
  @IsIn(["acesso", "esquecimento", "portabilidade"])
  kind!: "acesso" | "esquecimento" | "portabilidade";

  @ApiProperty({ enum: ["pessoa", "lead"] })
  @IsIn(["pessoa", "lead"])
  subjectType!: "pessoa" | "lead";

  @ApiProperty({ description: "Id da pessoa ou do lead titular do dado." })
  @IsUUID()
  subjectId!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiProperty({ required: false, description: "Usuário ativo que vai atender o pedido." })
  @IsOptional()
  @IsUUID()
  responsibleUserId?: string;
}

export class AssignDataSubjectRequestDto {
  @ApiProperty({ description: "Usuário ativo que vai atender o pedido." })
  @IsUUID()
  responsibleUserId!: string;
}
