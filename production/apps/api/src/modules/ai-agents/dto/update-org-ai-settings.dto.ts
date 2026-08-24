import { IsBoolean, IsNumber, IsObject, IsOptional, Min } from "class-validator";

/**
 * As chaves de API não vivem neste DTO. Até a Fase 3 (doc 14 §2, D01) elas ficavam em
 * `ai_credentials`, uma por provedor, cadastradas por `POST /ai/credentials/:provider`. A Fase 4
 * (D11/D17) removeu essa tabela: com o proxy de IA obrigatório, a chave que roda a chamada é a
 * do CMSaaS, e quem quiser usar chave própria a cadastra lá (Subscrição), não aqui.
 *
 * O que sobra aqui é a configuração de IA que não é credencial. `modelOverrides` fecha a
 * pendência §4.3 item 18 (`organizations.ai_model_overrides` existia como coluna, respeitada
 * pelo runtime, e só era editável por SQL).
 */
export class UpdateOrgAiSettingsDto {
  @IsBoolean()
  @IsOptional()
  aiEnabled?: boolean;

  @IsNumber()
  @Min(0)
  @IsOptional()
  monthlyBudgetUsd?: number;

  /**
   * Seleção de modelo por tipo de tarefa:
   * `{"raciocinio": {"provider": "anthropic", "model": "claude-opus-5"}}`.
   *
   * `null` explícito **limpa** o override e volta ao catálogo padrão do worker
   * (`infra/temporal/src/ai/model-catalog.ts`) — distinto de omitir o campo, que preserva o que
   * está gravado. A validação de tipo de tarefa e de modelo conhecido acontece no serviço,
   * contra o mesmo catálogo que o worker usa, para não duplicar a lista aqui num `@IsIn`.
   */
  @IsObject()
  @IsOptional()
  modelOverrides?: Record<string, { provider: string; model: string }> | null;
}
