import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsOptional, IsString, MinLength } from "class-validator";
import { CreateCompanyDto } from "./create-company.dto.js";

export class UpdateCompanyDto extends PartialType(CreateCompanyDto) {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  override name?: string;
}
