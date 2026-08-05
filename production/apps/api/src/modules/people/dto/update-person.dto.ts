import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsOptional, IsString, MinLength } from "class-validator";
import { CreatePersonDto } from "./create-person.dto.js";

export class UpdatePersonDto extends PartialType(CreatePersonDto) {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  override name?: string;
}
