import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsBoolean, IsOptional } from "class-validator";
import { CreateActivityDto } from "./create-activity.dto.js";

export class UpdateActivityDto extends PartialType(CreateActivityDto) {
  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — `true` arquiva; `false` desarquiva (só
   * org_admin, `ActivitiesService.update`).
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}
