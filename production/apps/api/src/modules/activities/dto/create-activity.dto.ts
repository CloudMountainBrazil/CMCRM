import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MinLength } from "class-validator";

export const ACTIVITY_KINDS = ["ligacao", "email", "reuniao", "nota"] as const;

export class CreateActivityDto {
  @ApiProperty({ enum: ACTIVITY_KINDS })
  @IsIn(ACTIVITY_KINDS)
  kind!: (typeof ACTIVITY_KINDS)[number];

  @ApiProperty()
  @IsString()
  @MinLength(1)
  subject!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiProperty({ required: false, description: "Se omitido, usa o momento do registro" })
  @IsOptional()
  @IsISO8601()
  occurredAt?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  opportunityId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  personId?: string;
}
