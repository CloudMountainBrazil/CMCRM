import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsOptional, IsString, MinLength } from "class-validator";
import { CreateCompanyDto } from "./create-company.dto.js";

/** `economicGroupId: null` desvincula do grupo (usado por `EconomicGroupsService.unlinkCompany`, doc 12 Fase 1) — já aceito por `CreateCompanyDto`, sem override aqui. */
export class UpdateCompanyDto extends PartialType(CreateCompanyDto) {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  override name?: string;
}
