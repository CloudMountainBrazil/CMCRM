import { Type } from "class-transformer";
import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMinSize,
  IsArray,
  IsISO4217CurrencyCode,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

export class CreateProposalItemDto {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  @ApiProperty()
  @IsNumber()
  @Min(0.01)
  quantity!: number;

  @ApiProperty({
    required: false,
    description: "Percentual de desconto (0-100) aplicado sobre este item",
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  discountPercent?: number;
}

export class CreateProposalDto {
  @ApiProperty()
  @IsUUID()
  opportunityId!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  // Piloto cloudflare (15/12/2026): moeda fora da lista ISO 4217 derrubava o resumo
  // (`toLocaleString` lança RangeError) com a proposta já gravada. Agora é 400 antes de gravar.
  @IsISO4217CurrencyCode()
  currency?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  validUntil?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  conditions?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  responsibleUserId?: string;

  @ApiProperty({ type: [CreateProposalItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateProposalItemDto)
  items!: CreateProposalItemDto[];
}
