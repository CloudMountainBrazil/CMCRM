import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsBoolean, IsOptional, IsString, MinLength, ValidateIf } from "class-validator";
import { CreateCompanyDto } from "./create-company.dto.js";

/** `economicGroupId: null` desvincula do grupo (usado por `EconomicGroupsService.unlinkCompany`, doc 12 Fase 1) — já aceito por `CreateCompanyDto`, sem override aqui. */
export class UpdateCompanyDto extends PartialType(CreateCompanyDto) {
  /** Obrigatório: ausente = não mexe; `null`/`""` = 400 com mensagem (nunca 200 silencioso nem 500). */
  @ApiProperty({ required: false })
  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: "o nome da empresa não pode ficar vazio" })
  @MinLength(1, { message: "o nome da empresa não pode ficar vazio" })
  override name?: string;

  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — `true` arquiva (recusado com 409 se houver
   * oportunidade aberta desta empresa); `false` desarquiva (só org_admin, `CompaniesService.
   * update`). Sem rota `DELETE` dedicada, mesmo padrão de `AiKnowledgeService`.
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}
