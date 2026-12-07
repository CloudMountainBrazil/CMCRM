import { ApiProperty } from "@nestjs/swagger";
import { IsString } from "class-validator";

/** Teto do nome da organização: cabe no cabeçalho, na assinatura de e-mail e no nome do arquivo de exportação. */
export const ORGANIZATION_NAME_MAX_LENGTH = 120;

/**
 * Renomear a organização (`PATCH /organizations/me/name`, só `org_admin`). Só o NOME de exibição
 * muda: o `slug` é identidade técnica (aparece em URL e no vínculo com o par) e nunca é tocado.
 * Obrigatório, sem espaços nas pontas, no máximo `ORGANIZATION_NAME_MAX_LENGTH` — as três regras
 * moram em `OrganizationsService.updateName`, porque dependem do valor já aparado.
 */
export class UpdateOrganizationNameDto {
  @ApiProperty({ maxLength: ORGANIZATION_NAME_MAX_LENGTH })
  @IsString({ message: "o nome da organização é obrigatório" })
  name!: string;
}
