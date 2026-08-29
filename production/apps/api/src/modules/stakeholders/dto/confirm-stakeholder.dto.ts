import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsUUID } from "class-validator";
import { PERSON_DECISION_ROLES } from "../../people/dto/create-person.dto.js";

/** Enum fixo, não taxonomia — ver nota de `0079_opportunity_stakeholders.ts`. */
export const STAKEHOLDER_INTERESTS = ["alto", "medio", "baixo"] as const;

export class ConfirmStakeholderDto {
  @ApiProperty({ description: "Pessoa candidata (já vinculada à empresa da oportunidade)" })
  @IsUUID()
  personId!: string;

  @ApiProperty({ required: false, enum: PERSON_DECISION_ROLES })
  @IsOptional()
  @IsIn(PERSON_DECISION_ROLES)
  role?: (typeof PERSON_DECISION_ROLES)[number];

  /** Validado contra `taxonomy_terms` (kind `contact_influence`) no serviço, não aqui. */
  @ApiProperty({ required: false })
  @IsOptional()
  influence?: string;

  @ApiProperty({ required: false, enum: STAKEHOLDER_INTERESTS })
  @IsOptional()
  @IsIn(STAKEHOLDER_INTERESTS)
  interest?: (typeof STAKEHOLDER_INTERESTS)[number];

  /** Validado contra `taxonomy_terms` (kind `contact_stance`) no serviço, não aqui. */
  @ApiProperty({ required: false })
  @IsOptional()
  stance?: string;

  @ApiProperty({
    required: false,
    description:
      "Reporta a outro stakeholder CONFIRMADO desta mesma oportunidade (referência a personId)",
  })
  @IsOptional()
  @IsUUID()
  reportsToPersonId?: string;
}
