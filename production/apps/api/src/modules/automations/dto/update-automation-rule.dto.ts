import { ApiProperty } from "@nestjs/swagger";
import {
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
} from "class-validator";
import type { AutomationCondition } from "../automation-condition.js";

/**
 * Nunca `entityType`/`triggerType`/`actionType` — trocar o tipo de gatilho ou ação depois de
 * `automation_runs` já gravado com o desenho antigo corromperia a auditoria, mesmo raciocínio
 * de `UpdateCustomFieldDefinitionDto` nunca aceitar `entityType`/`fieldType`.
 */
export class UpdateAutomationRuleDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  triggerField?: string;

  @ApiProperty({ required: false, description: "Só em 'chegar_data'." })
  @IsOptional()
  @IsInt()
  @Min(-3650)
  @Max(3650)
  triggerDays?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsObject()
  condition?: AutomationCondition;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsObject()
  actionPayload?: Record<string, unknown>;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
