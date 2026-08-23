import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

/**
 * Fase 2 de `fleet-manager:docs/cdc/14`, item 6 (ADR 0013 §2.4) — a chave da API da instalação
 * contra o CMSaaS, entrando pela tela. Write-only: nada aqui volta na resposta, só os 4 últimos
 * caracteres, pelo mesmo padrão de `ai_credentials`.
 *
 * `MinLength(8)` não é validação de formato — é a recusa de um valor que obviamente não é uma
 * chave (campo colado pela metade, espaço em branco). O formato real de uma API key do CMSaaS não
 * é documentado em contrato nenhum, e inventar um `@Matches` aqui seria afirmar uma regra que o
 * outro lado não garante: no dia em que o CMSaaS mudar o prefixo, a tela recusaria a chave certa.
 * Quem valida a chave de verdade é o CMSaaS, e é para isso que existe o botão de testar conexão.
 */
export class UpdateCmsaasApiKeyDto {
  @ApiProperty({
    description: "Chave da API da instalação no CMSaaS. Gravada cifrada; nunca devolvida.",
  })
  @IsString()
  @MinLength(8)
  @MaxLength(500)
  apiKey!: string;
}
