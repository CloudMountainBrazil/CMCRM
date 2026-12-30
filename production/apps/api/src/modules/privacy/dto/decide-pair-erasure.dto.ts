import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";

export class DecidePairErasureDto {
  @IsIn(["swap_name", "swap_name_remove_text", "keep"])
  decision!: "swap_name" | "swap_name_remove_text" | "keep";

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
