import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";

const TARGET_TYPES = ["lead", "opportunity", "company"] as const;
const MODES = ["real", "dry_run", "teste_real"] as const;

export class RunAgentDto {
  @IsIn(TARGET_TYPES)
  @IsOptional()
  targetType?: (typeof TARGET_TYPES)[number];

  @IsUUID()
  @IsOptional()
  targetId?: string;

  @IsIn(MODES)
  @IsOptional()
  mode?: (typeof MODES)[number];

  /** Fase 19 (doc 12 §3, Parte B — "Inteligência - Análise de IA") — prompt livre em linguagem natural, só usado pelo agente `analise-ia` (`targetTypes: ["none"]`, sem alvo de entidade). */
  @IsString()
  @IsOptional()
  @MaxLength(2000)
  prompt?: string;
}
