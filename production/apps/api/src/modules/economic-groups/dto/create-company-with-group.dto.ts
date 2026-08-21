import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsOptional, IsString, MinLength, ValidateNested } from "class-validator";
import { CreateCompanyDto } from "../../companies/dto/create-company.dto.js";

/**
 * Fase 4 do doc 19 — a empresa e o grupo econômico numa chamada só, quando o quadro de
 * sócios prova o vínculo (sócio pessoa jurídica NACIONAL: a holding é a cabeça).
 *
 * `holdingCnpj` é o CNPJ da **matriz** da holding, montado a partir da raiz de 8 dígitos que
 * a Receita publica (achado A03) e já validado pelo dígito verificador antes de chegar aqui.
 */
export class CreateCompanyWithGroupDto {
  @ApiProperty({ type: CreateCompanyDto })
  @ValidateNested()
  @Type(() => CreateCompanyDto)
  company!: CreateCompanyDto;

  @ApiProperty({ example: "46294688000160" })
  @IsString()
  @MinLength(14)
  holdingCnpj!: string;

  /** Razão social da holding, quando a tela já a consultou — evita uma consulta repetida. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  holdingName?: string;

  @ApiProperty({ example: "Grupo SEARA HOLDING LTDA" })
  @IsString()
  @MinLength(1)
  groupName!: string;
}
