import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/**
 * F7 do doc 16 (D18) — o pedido de cancelamento feito pelo vendedor.
 *
 * O mínimo de 10 caracteres é o mesmo do contrato (`justification: { minLength: 10 }`), e está
 * aqui para o pedido ser recusado ANTES de nascer: um pedido criado, aprovado pelo líder e só
 * então recusado pelo outro lado desperdiça a decisão de uma pessoa.
 */
export class PedirCancelamentoDto {
  @ApiProperty({ description: "Por que a demanda deve ser cancelada. Viaja ao PreSales." })
  @IsString()
  @MinLength(10, { message: "a justificativa precisa ter ao menos 10 caracteres (D18)" })
  @MaxLength(2000)
  justification!: string;
}

/** F7 (D18) — o veredito do líder direto. */
export class DecidirCancelamentoDto {
  @ApiProperty({ description: "true aprova e manda ao PreSales; false recusa e nada sai daqui." })
  @IsBoolean()
  aprovado!: boolean;

  @ApiPropertyOptional({ description: "Nota da decisão, mostrada a quem pediu." })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
