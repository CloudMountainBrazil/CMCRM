import { ApiProperty } from "@nestjs/swagger";
import { IsNumber, IsOptional, IsString, IsUUID, Min } from "class-validator";

export class CreateOpportunityProductDto {
  @ApiProperty({ description: "Produto do catálogo (`products`, status ativo)" })
  @IsUUID()
  productId!: string;

  @ApiProperty({ required: false, description: "Padrão: 1" })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  quantity?: number;

  @ApiProperty({
    required: false,
    description: "Padrão: referencePrice do produto no catálogo no momento do vínculo",
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedPrice?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  notes?: string;
}
