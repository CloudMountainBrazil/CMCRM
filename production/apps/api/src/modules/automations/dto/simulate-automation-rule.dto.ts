import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsObject, IsOptional, IsUUID } from "class-validator";
import { AUTOMATION_ENTITY_TYPES, AUTOMATION_TRIGGER_TYPES } from "../automations.constants.js";
import type { AutomationCondition } from "../automation-condition.js";

export class SimulateAutomationRuleDto {
  @ApiProperty({ enum: AUTOMATION_ENTITY_TYPES })
  @IsIn(AUTOMATION_ENTITY_TYPES)
  entityType!: (typeof AUTOMATION_ENTITY_TYPES)[number];

  @ApiProperty({ enum: AUTOMATION_TRIGGER_TYPES })
  @IsIn(AUTOMATION_TRIGGER_TYPES)
  triggerType!: (typeof AUTOMATION_TRIGGER_TYPES)[number];

  @ApiProperty()
  @IsUUID()
  entityId!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsObject()
  condition?: AutomationCondition;
}
