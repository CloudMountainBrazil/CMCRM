import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID } from "class-validator";

export const COMPANY_LINK_TYPES = ["funcionario", "consultor", "terceiro", "socio"] as const;

export class LinkCompanyDto {
  @ApiProperty()
  @IsUUID()
  companyId!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  department?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  isCurrent?: boolean;

  @ApiProperty({ required: false, enum: COMPANY_LINK_TYPES })
  @IsOptional()
  @IsIn(COMPANY_LINK_TYPES)
  linkType?: (typeof COMPANY_LINK_TYPES)[number];
}
