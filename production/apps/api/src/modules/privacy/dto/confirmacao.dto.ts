import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { MOTIVOS_DE_ENCERRAMENTO, type MotivoDeEncerramento } from "db";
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

const MOTIVOS = Object.keys(MOTIVOS_DE_ENCERRAMENTO);

export class EncerrarTrocaDto extends ConfirmacaoDto {
  @ApiProperty({ enum: MOTIVOS })
  @IsIn(MOTIVOS, { message: "Escolha o motivo na lista." })
  motivo!: MotivoDeEncerramento;

  @ApiProperty({
    required: false,
    description: "A chave se perdeu de vez. Exigida pelo motivo chave_perdida ou se falta chave.",
  })
  @IsOptional()
  @IsBoolean()
  confirmaPerdaDaChave?: boolean;
}
