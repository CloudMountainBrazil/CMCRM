import { IsBoolean, IsIn, IsOptional } from "class-validator";

const AUTONOMY_LEVELS = [
  "automatico_informativo",
  "pacote_aprovacao",
  "aprovacao_antes_envio",
  "sempre_humana",
  "n5_opcional",
] as const;

export class UpdateAgentSettingsDto {
  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsIn(AUTONOMY_LEVELS)
  @IsOptional()
  autonomyLevel?: (typeof AUTONOMY_LEVELS)[number];
}
