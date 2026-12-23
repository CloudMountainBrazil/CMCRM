import { ApiProperty } from "@nestjs/swagger";
import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";
import { AUTOMATION_ENTITY_TYPES, AUTOMATION_TRIGGER_TYPES } from "../automations.constants.js";
import type { AutomationCondition } from "../automation-condition.js";

export class SimulateAutomationRuleDto {
  @ApiProperty({ enum: AUTOMATION_ENTITY_TYPES })
  @IsIn(AUTOMATION_ENTITY_TYPES)
  entityType!: (typeof AUTOMATION_ENTITY_TYPES)[number];

  @ApiProperty({ enum: AUTOMATION_TRIGGER_TYPES })
  @IsIn(AUTOMATION_TRIGGER_TYPES)
  triggerType!: (typeof AUTOMATION_TRIGGER_TYPES)[number];

  /** Dispensável em 'chegar_data', que conta quantos registros a regra pegaria hoje. */
  @ApiProperty({ required: false })
  @ValidateIf(
    (dto: SimulateAutomationRuleDto) => dto.triggerType !== "chegar_data" || !!dto.entityId,
  )
  @IsUUID()
  entityId?: string;

  @ApiProperty({ required: false })
  @ValidateIf((dto: SimulateAutomationRuleDto) => dto.triggerType === "chegar_data")
  @IsString()
  @MaxLength(100)
  triggerField?: string;

  @ApiProperty({ required: false })
  @ValidateIf((dto: SimulateAutomationRuleDto) => dto.triggerType === "chegar_data")
  @IsInt()
  @Min(-3650)
  @Max(3650)
  triggerDays?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsObject()
  condition?: AutomationCondition;

  /** Modelos da tarefa, para a prévia do texto com o dado deste registro. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  taskTitle?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  taskDescription?: string;
}
