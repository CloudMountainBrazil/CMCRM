import { ApiProperty } from "@nestjs/swagger";
import {
  IsISO8601,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  MaxLength,
} from "class-validator";

export class CreateSalesTargetDto {
  @ApiProperty({
    required: false,
    description: "Alvo: vendedor (informe userId OU teamId, nunca os dois)",
  })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiProperty({
    required: false,
    description: "Alvo: equipe (informe userId OU teamId, nunca os dois)",
  })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiProperty()
  @IsISO8601()
  periodStart!: string;

  @ApiProperty()
  @IsISO8601()
  periodEnd!: string;

  @ApiProperty()
  @IsNumber()
  @IsPositive()
  amount!: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;
}
