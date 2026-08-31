import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsOptional, Max, Min } from "class-validator";

/**
 * F3 do doc 17 (01/09/2026) — os sete campos da política, todos opcionais.
 *
 * Opcionais porque a tela pode mandar só o que mudou: `normalizarPolitica` completa o resto com o
 * que já está gravado, e não com o padrão de fábrica — mandar um campo só não deve reverter os
 * outros seis.
 *
 * Os limites repetem `LIMITES_DA_POLITICA` e os CHECKs da migration 0083. Aqui eles existem para
 * devolver um 400 legível; o grampeamento em `normalizarPolitica` é o que garante que um valor
 * fora da faixa nunca chegue ao banco.
 */
export class UpdatePasswordPolicyDto {
  @ApiPropertyOptional({ minimum: 8, maximum: 128, description: "Comprimento mínimo da senha." })
  @IsOptional()
  @IsInt()
  @Min(8)
  @Max(128)
  comprimento_minimo?: number;

  @ApiPropertyOptional({ description: "Exigir ao menos uma letra maiúscula (Unicode)." })
  @IsOptional()
  @IsBoolean()
  exigir_maiuscula?: boolean;

  @ApiPropertyOptional({ description: "Exigir ao menos uma letra minúscula (Unicode)." })
  @IsOptional()
  @IsBoolean()
  exigir_minuscula?: boolean;

  @ApiPropertyOptional({ description: "Exigir ao menos um dígito." })
  @IsOptional()
  @IsBoolean()
  exigir_numero?: boolean;

  @ApiPropertyOptional({
    description: "Exigir ao menos um caractere que não seja letra nem número (acento é letra).",
  })
  @IsOptional()
  @IsBoolean()
  exigir_especial?: boolean;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 24,
    description: "Quantas senhas anteriores não podem ser reusadas. 0 desliga a verificação.",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(24)
  historico_de_reuso?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 3650,
    description: "Dias até a senha vencer e a troca virar obrigatória. 0 = sem validade.",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3650)
  validade_em_dias?: number;
}
