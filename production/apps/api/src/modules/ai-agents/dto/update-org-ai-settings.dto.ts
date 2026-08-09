import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, Min, MinLength } from "class-validator";

// Fix 3 (painel de fidelidade): só "openai" era aceito aqui — achado real reportado pelo
// proprietário do produto ("como vou colocar a chave da Anthropic ou Gemini? está incompleto").
// O runtime (infra/temporal/src/ai/agent-runtime.ts) agora tem um adaptador real por provedor.
const BYO_PROVIDERS = ["openai", "anthropic", "gemini"] as const;

export class UpdateOrgAiSettingsDto {
  @IsBoolean()
  @IsOptional()
  aiEnabled?: boolean;

  @IsNumber()
  @Min(0)
  @IsOptional()
  monthlyBudgetUsd?: number;

  @IsIn(BYO_PROVIDERS)
  @IsOptional()
  byoProvider?: (typeof BYO_PROVIDERS)[number];

  @IsString()
  @MinLength(10)
  @IsOptional()
  byoApiKey?: string;

  @IsBoolean()
  @IsOptional()
  clearByoKey?: boolean;
}
