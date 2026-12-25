import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsBoolean,
  IsDefined,
  IsEmail,
  IsOptional,
  IsString,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";

export class BootstrapAdminDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  nomeCompleto!: string;

  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({ description: "Obrigatória, salvo com `modoIntegrado: true`." })
  @IsOptional()
  @IsString()
  @MinLength(8)
  senha?: string;
}

export class BootstrapOrganizationDetailsDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  nomeExibicao!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  razaoSocial!: string;

  @ApiProperty()
  @IsString()
  @MinLength(14)
  cnpj!: string;

  @ApiProperty()
  @IsString()
  pais!: string;

  @ApiProperty()
  @IsString()
  fusoHorario!: string;

  @ApiProperty()
  @IsString()
  moeda!: string;
}

export class BootstrapTeamDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  nome!: string;
}

/**
 * Espelha exatamente `SetupAdminData`/`SetupOrganizationData`/`SetupTeamsData`
 * (a tela navegável de validação do Gate E/src/pages/setup/steps.ts) — o wizard de Setup real (Fase 1) evolui
 * as mesmas 3 sub-etapas do protótipo (doc 10 §2 item 7), só troca `localStorage` por esta
 * chamada real de uma vez ao fim da etapa "Equipes".
 */
export class BootstrapOrganizationDto {
  @ApiPropertyOptional({
    description:
      "CMIaM: a organização nasce aceitando entrada só pelo CMIaM, sem conta nenhuma; o primeiro administrador é escolhido lá. Não envie `admin`.",
  })
  @IsOptional()
  @IsBoolean()
  modoIntegrado?: boolean;

  @ApiPropertyOptional({
    type: BootstrapAdminDto,
    description: "Obrigatório, salvo com `modoIntegrado: true` (aí não pode vir).",
  })
  @ValidateIf((o: BootstrapOrganizationDto) => !o.modoIntegrado || o.admin !== undefined)
  @IsDefined()
  @ValidateNested()
  @Type(() => BootstrapAdminDto)
  admin?: BootstrapAdminDto;

  @ApiProperty({ type: BootstrapOrganizationDetailsDto })
  @ValidateNested()
  @Type(() => BootstrapOrganizationDetailsDto)
  organization!: BootstrapOrganizationDetailsDto;

  @ApiProperty({ type: [BootstrapTeamDto] })
  @ValidateNested({ each: true })
  @Type(() => BootstrapTeamDto)
  @ArrayMinSize(1)
  teams!: BootstrapTeamDto[];
}
