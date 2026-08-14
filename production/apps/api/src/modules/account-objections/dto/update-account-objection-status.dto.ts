import { IsIn } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import {
  ACCOUNT_OBJECTION_RESOLUTIONS,
  type AccountObjectionResolution,
} from "../account-objections.service.js";

export class UpdateAccountObjectionStatusDto {
  @ApiProperty({ enum: ACCOUNT_OBJECTION_RESOLUTIONS })
  @IsIn(ACCOUNT_OBJECTION_RESOLUTIONS)
  status!: AccountObjectionResolution;
}
