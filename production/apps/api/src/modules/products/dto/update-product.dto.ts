import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsString, MinLength, ValidateIf } from "class-validator";
import { CreateProductDto } from "./create-product.dto.js";

/**
 * Campos obrigatórios na edição: ausente = não mexe; `null`/`""` = 400 com mensagem (CRM-CNPJ —
 * `@IsOptional()` deixava o `null` passar até o banco: 500, ou "apagar" que não apagava).
 */
export class UpdateProductDto extends PartialType(CreateProductDto) {
  @ApiProperty({ required: false })
  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: "o código do produto não pode ficar vazio" })
  @MinLength(1, { message: "o código do produto não pode ficar vazio" })
  override code?: string;

  @ApiProperty({ required: false })
  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: "o nome do produto não pode ficar vazio" })
  @MinLength(1, { message: "o nome do produto não pode ficar vazio" })
  override name?: string;

  @ApiProperty({ required: false })
  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: "a unidade do produto não pode ficar vazia" })
  @MinLength(1, { message: "a unidade do produto não pode ficar vazia" })
  override unit?: string;
}
