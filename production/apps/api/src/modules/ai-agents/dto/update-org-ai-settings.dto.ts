import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, Min, MinLength } from "class-validator";

const BYO_PROVIDERS = ["openai"] as const;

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
