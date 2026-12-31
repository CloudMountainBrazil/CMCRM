import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { AnonymizeContactDto } from "./anonymize-contact.dto.js";

/** Ação sem volta: a senha de quem executa (conta própria). Conta do CMIaM não manda nada. */
export class ConfirmacaoDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  senha?: string;
}

export class AnonymizeConfirmadoDto extends AnonymizeContactDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  senha?: string;
}

export const FORMAS_DE_ENTREGA = ["email", "pessoalmente", "correio", "outro"] as const;

export class EntregarPedidoDto {
  @ApiProperty({ enum: FORMAS_DE_ENTREGA })
  @IsIn(FORMAS_DE_ENTREGA)
  forma!: (typeof FORMAS_DE_ENTREGA)[number];

  @ApiProperty({ description: "Resposta dada ao titular." })
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  resposta!: string;
}

export class EncerrarTrocaDto extends ConfirmacaoDto {
  @ApiProperty({ minLength: 10, maxLength: 500 })
  @IsString()
  @MinLength(10, { message: "Escreva o motivo com pelo menos 10 caracteres." })
  @MaxLength(500)
  motivo!: string;
}
