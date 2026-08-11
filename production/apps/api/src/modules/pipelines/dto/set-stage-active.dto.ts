import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean } from "class-validator";

export class SetStageActiveDto {
  @ApiProperty()
  @IsBoolean()
  active!: boolean;
}
