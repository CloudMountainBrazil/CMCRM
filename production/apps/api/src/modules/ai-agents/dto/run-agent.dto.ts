import { IsIn, IsOptional, IsUUID } from "class-validator";

const TARGET_TYPES = ["lead", "opportunity", "company"] as const;
const MODES = ["real", "dry_run"] as const;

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
}
