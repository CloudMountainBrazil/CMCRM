import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";

export class LinkCompanyDto {
  @ApiProperty()
  @IsUUID()
  companyId!: string;
}
