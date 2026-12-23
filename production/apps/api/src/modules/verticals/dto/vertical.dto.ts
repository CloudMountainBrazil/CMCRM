import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

const aparado = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().replace(/\s+/g, " ") : value;

export class CreateVerticalDto {
  @ApiProperty()
  @Transform(aparado)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;
}

export class UpdateVerticalDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @Transform(aparado)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  sortOrder?: number;
}

/** Sem corpo: liga todos os de nome igual. Com os dois: liga aquele texto ao item escolhido. */
export class LinkVerticalDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  text?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  verticalId?: string;
}
