import { IsBoolean, IsNumber, IsObject, IsOptional, Min } from "class-validator";

/**
 * Fase 3 (doc 14 §2, decisão D01) — as chaves de API **saíram deste DTO**. Cadastrar credencial
 * agora é `POST /ai/credentials/:provider` (`AiCredentialsService`), uma por provedor, porque a
 * chave única que vivia em `organizations.ai_byo_*` não conseguia representar D01 ("uma por
 * provider, até 3") e deixava o fallback entre provedores da Fase 2 sem matéria-prima.
 *
 * O que sobra aqui é a configuração de IA que não é credencial. `modelOverrides` é novo e fecha
 * a pendência §4.3 item 18 (`organizations.ai_model_overrides` existia como coluna, respeitada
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
