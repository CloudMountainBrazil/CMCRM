import { ApiProperty } from "@nestjs/swagger";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from "class-validator";
import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_ENTITY_TYPES,
  AUTOMATION_TRIGGER_TYPES,
} from "../automations.constants.js";
import type { AutomationCondition } from "../automation-condition.js";

export class CreateAutomationRuleDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ enum: AUTOMATION_ENTITY_TYPES })
  @IsIn(AUTOMATION_ENTITY_TYPES)
  entityType!: (typeof AUTOMATION_ENTITY_TYPES)[number];

  @ApiProperty({ enum: AUTOMATION_TRIGGER_TYPES })
  @IsIn(AUTOMATION_TRIGGER_TYPES)
  triggerType!: (typeof AUTOMATION_TRIGGER_TYPES)[number];

  @ApiProperty({
    required: false,
    description:
      "Obrigatório em 'mudanca_campo' e 'chegar_data': nome do campo nativo ou 'custom:<id>'.",
  })
  @ValidateIf(
    (dto: CreateAutomationRuleDto) =>
      dto.triggerType === "mudanca_campo" || dto.triggerType === "chegar_data",
  )
  @IsString()
  @MinLength(1)
  triggerField?: string;

  @ApiProperty({
    required: false,
    description: "Só em 'chegar_data': dias em relação à data (negativo = antes, 0 = no dia).",
  })
  @ValidateIf((dto: CreateAutomationRuleDto) => dto.triggerType === "chegar_data")
  @IsInt()
  @Min(-3650)
  @Max(3650)
  triggerDays?: number;

  @ApiProperty({ required: false, description: "Árvore all/any/cláusula; ausente = sem condição." })
  @IsOptional()
  @IsObject()
  condition?: AutomationCondition;

  @ApiProperty({ enum: AUTOMATION_ACTION_TYPES })
  @IsIn(AUTOMATION_ACTION_TYPES)
  actionType!: (typeof AUTOMATION_ACTION_TYPES)[number];

  @ApiProperty({
    description:
      "Formato depende de actionType — ver AutomationRulesService.validateActionPayload.",
  })
  @IsObject()
  actionPayload!: Record<string, unknown>;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
