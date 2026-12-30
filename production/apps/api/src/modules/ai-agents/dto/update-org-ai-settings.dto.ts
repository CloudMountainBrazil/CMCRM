import { IsBoolean, IsInt, IsNumber, IsOptional, Max, Min } from "class-validator";

/**
 * As chaves de API não vivem neste DTO. Até a Fase 3 (doc 14 §2, D01) elas ficavam em
 * `ai_credentials`, uma por provedor, cadastradas por `POST /ai/credentials/:provider`. A Fase 4
 * (D11/D17) removeu essa tabela: com o proxy de IA obrigatório, a chave que roda a chamada é a
 * do CMSaaS, e quem quiser usar chave própria a cadastra lá (Subscrição), não aqui.
 *
 * O que sobra aqui é a configuração de IA que não é credencial. `modelOverrides` SAIU (CM2,
 * 30/11/2026, decisão do dono: o CMSaaS define o modelo, o produto não); a coluna
 * `organizations.ai_model_overrides` permanece sem uso.
 */
export class UpdateOrgAiSettingsDto {
  @IsBoolean()
  @IsOptional()
  aiEnabled?: boolean;

  @IsNumber()
  @Min(0)
  @IsOptional()
  monthlyBudgetUsd?: number;

  /** Limite opcional em reais; `null` retira. Conferido com a última PTAX e 10% de margem. */
  @IsNumber()
  @Min(0)
  @IsOptional()
  monthlyBudgetBrl?: number | null;

  /**
   * CRM-Q3 (b): análises automáticas de IA (ao criar empresa ou torná-la estratégica) que cada
   * usuário pode disparar em 24 horas. 0 desliga o gatilho automático.
   */
  @IsInt()
  @Min(0)
  @Max(1000)
  @IsOptional()
  autoAnalysisPerUserDaily?: number;
}
