import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsBoolean, IsOptional, IsString, MinLength } from "class-validator";
import { CreateEconomicGroupDto } from "./create-economic-group.dto.js";

export class UpdateEconomicGroupDto extends PartialType(CreateEconomicGroupDto) {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  override name?: string;

  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — `true` arquiva; `false` desarquiva (só
   * org_admin, `EconomicGroupsService.update`).
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}
