import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsBoolean, IsOptional, IsString, MinLength } from "class-validator";
import { CreatePersonDto } from "./create-person.dto.js";

export class UpdatePersonDto extends PartialType(CreatePersonDto) {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  override name?: string;

  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — `true` arquiva (recusado com 409 se a pessoa
   * for stakeholder de oportunidade aberta); `false` desarquiva (só org_admin,
   * `PeopleService.update`).
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}
