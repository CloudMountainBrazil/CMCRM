import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

// Achado Baixo da revisão de segurança independente desta fase: único endpoint do CRM com
// custo monetário real por chamada — `provider`/`model` livres (sem allow-list) permitiam
// que o cliente escolhesse qualquer valor, repassado sem validação ao CMSaaS. O CMSaaS já
// valida contra a config real da instalação (defesa real), mas allow-list aqui é defesa em
// profundidade barata. Único provider/model reais usados em qualquer lugar do projeto hoje
// (`infra/temporal/src/ai/agent-runtime.ts`/`documents/briefing.ts`) — não inventa opção
// nova sem uso real.
const AI_PROXY_PROVIDERS = ["openai"] as const;
const AI_PROXY_MODELS = ["gpt-4o-mini"] as const;

export class RunAiProxyTestDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  prompt!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  taskType?: string;

  @ApiProperty({ required: false, enum: AI_PROXY_PROVIDERS })
  @IsOptional()
  @IsIn(AI_PROXY_PROVIDERS)
  provider?: (typeof AI_PROXY_PROVIDERS)[number];

  @ApiProperty({ required: false, enum: AI_PROXY_MODELS })
  @IsOptional()
  @IsIn(AI_PROXY_MODELS)
  model?: (typeof AI_PROXY_MODELS)[number];
}
